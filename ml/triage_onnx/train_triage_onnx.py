"""Fine-tune and export a QInt8 ONNX 4-class triage classifier for AuraMail.

Intended for execution on Google Colab (via Google Colab CLI or notebook):
  python train_triage_onnx.py --dataset /content/triage_dataset.jsonl --output-dir /content/out
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
import torch
import torch.nn as nn
from datasets import Dataset
from onnxruntime.quantization import QuantType, quantize_dynamic
from sklearn.metrics import classification_report, f1_score
from sklearn.model_selection import train_test_split
from transformers import (
    AutoModelForSequenceClassification,
    AutoTokenizer,
    Trainer,
    TrainingArguments,
)

LABELS = ["newsletter", "phishing", "urgent", "perso"]
LABEL_TO_ID: Dict[str, int] = {label: idx for idx, label in enumerate(LABELS)}
BASE_MODEL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
MAX_LENGTH = 256


def load_jsonl_dataset(path: str) -> Tuple[List[str], List[int]]:
    texts: List[str] = []
    labels: List[int] = []
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            raw_label = str(row.get("label") or row.get("tag") or "").strip().lower()
            if raw_label not in LABEL_TO_ID:
                continue
            text = str(row.get("text") or "").strip()
            if not text:
                sender = str(row.get("sender") or "")
                subject = str(row.get("subject") or "")
                snippet = str(row.get("snippet") or "")
                text = f"From: {sender}\nSubject: {subject}\n{snippet}".strip()
            if text:
                texts.append(text)
                labels.append(LABEL_TO_ID[raw_label])
    if len(texts) < 20:
        raise ValueError(f"Dataset too small ({len(texts)} valid rows) at {path}")
    return texts, labels


def fit_temperature_scaling(logits: np.ndarray, labels: np.ndarray) -> float:
    logits_t = torch.tensor(logits, dtype=torch.float32)
    labels_t = torch.tensor(labels, dtype=torch.long)
    temperature = nn.Parameter(torch.ones(1) * 1.0)
    optimizer = torch.optim.LBFGS([temperature], lr=0.05, max_iter=50)
    criterion = nn.CrossEntropyLoss()

    def closure():
        optimizer.zero_grad()
        loss = criterion(logits_t / temperature.clamp(min=0.1, max=10.0), labels_t)
        loss.backward()
        return loss

    optimizer.step(closure)
    return float(temperature.detach().clamp(min=0.1, max=10.0).item())


def compute_ece(probs: np.ndarray, labels: np.ndarray, n_bins: int = 10) -> float:
    confidences = probs.max(axis=1)
    predictions = probs.argmax(axis=1)
    accuracies = (predictions == labels).astype(float)
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    for i in range(n_bins):
        mask = (confidences > bins[i]) & (confidences <= bins[i + 1])
        if np.any(mask):
            ece += np.abs(accuracies[mask].mean() - confidences[mask].mean()) * mask.mean()
    return float(ece)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description="Train & export QInt8 ONNX triage model")
    parser.add_argument("--dataset", required=True, help="Path to 4-class JSONL dataset")
    parser.add_argument("--output-dir", default="./triage_onnx_out", help="Output directory")
    parser.add_argument("--epochs", type=int, default=4)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--lr", type=float, default=3e-5)
    args = parser.parse_args()

    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    texts, labels = load_jsonl_dataset(args.dataset)
    x_train, x_val, y_train, y_val = train_test_split(
        texts, labels, test_size=0.15, random_state=42, stratify=labels
    )

    tokenizer = AutoTokenizer.from_pretrained(BASE_MODEL)

    def tokenize_batch(batch):
        return tokenizer(
            batch["text"],
            truncation=True,
            padding="max_length",
            max_length=MAX_LENGTH,
        )

    train_ds = Dataset.from_dict({"text": x_train, "label": y_train}).map(
        tokenize_batch, batched=True
    )
    val_ds = Dataset.from_dict({"text": x_val, "label": y_val}).map(
        tokenize_batch, batched=True
    )

    model = AutoModelForSequenceClassification.from_pretrained(
        BASE_MODEL,
        num_labels=len(LABELS),
        id2label={i: l for i, l in enumerate(LABELS)},
        label2id=LABEL_TO_ID,
    )

    training_args = TrainingArguments(
        output_dir=str(out_dir / "checkpoints"),
        num_train_epochs=args.epochs,
        per_device_train_batch_size=args.batch_size,
        per_device_eval_batch_size=args.batch_size,
        learning_rate=args.lr,
        weight_decay=0.01,
        eval_strategy="epoch",
        save_strategy="epoch",
        load_best_model_at_end=True,
        metric_for_best_model="eval_loss",
        logging_steps=20,
        report_to="none",
    )

    trainer = Trainer(
        model=model,
        args=training_args,
        train_dataset=train_ds,
        eval_dataset=val_ds,
    )
    trainer.train()

    preds = trainer.predict(val_ds)
    val_logits = preds.predictions
    val_labels = np.array(y_val)
    val_pred_ids = val_logits.argmax(axis=1)

    macro_f1 = f1_score(val_labels, val_pred_ids, average="macro")
    print(f"\nValidation Macro-F1: {macro_f1:.4f}")
    print(classification_report(val_labels, val_pred_ids, target_names=LABELS, digits=4))

    temperature = fit_temperature_scaling(val_logits, val_labels)
    scaled_exp = np.exp(val_logits / temperature - (val_logits / temperature).max(axis=1, keepdims=True))
    calibrated_probs = scaled_exp / scaled_exp.sum(axis=1, keepdims=True)
    ece = compute_ece(calibrated_probs, val_labels)
    print(f"Fitted temperature={temperature:.4f}, calibrated ECE={ece:.4f}")

    # Export FP32 ONNX then quantize dynamically to QInt8.
    model.eval().cpu()
    dummy = tokenizer(
        "Sample email for ONNX export",
        return_tensors="pt",
        truncation=True,
        padding="max_length",
        max_length=MAX_LENGTH,
    )
    fp32_path = out_dir / "model_fp32.onnx"
    qint8_path = out_dir / "model_qint8.onnx"

    torch.onnx.export(
        model,
        (dummy["input_ids"], dummy["attention_mask"]),
        str(fp32_path),
        input_names=["input_ids", "attention_mask"],
        output_names=["logits"],
        dynamic_axes={
            "input_ids": {0: "batch", 1: "seq"},
            "attention_mask": {0: "batch", 1: "seq"},
            "logits": {0: "batch"},
        },
        opset_version=17,
    )

    quantize_dynamic(
        model_input=str(fp32_path),
        model_output=str(qint8_path),
        weight_type=QuantType.QInt8,
    )
    if fp32_path.exists():
        os.remove(fp32_path)

    tokenizer.save_pretrained(str(out_dir))
    tok_path = out_dir / "tokenizer.json"
    calib_path = out_dir / "calibration.json"
    with open(calib_path, "w", encoding="utf-8") as f:
        json.dump(
            {
                "temperature": temperature,
                "ece": ece,
                "macro_f1": float(macro_f1),
                "labels": LABELS,
                "max_length": MAX_LENGTH,
            },
            f,
            indent=2,
        )

    print("\n=== Exported Artifacts & SHA-256 Checksums ===")
    for p in [qint8_path, tok_path, calib_path]:
        if p.exists():
            print(f"{p.name}: {sha256_file(p)} ({p.stat().st_size / (1024 * 1024):.2f} MB)")


if __name__ == "__main__":
    main()
