import unsloth
import glob
import os
import shutil
import subprocess
import sys

print("=== 1. GPU Check ===", flush=True)
print(
    subprocess.check_output(
        ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"]
    ).decode(),
    flush=True,
)

print("=== 2. Installing Unsloth & dependencies ===", flush=True)
subprocess.check_call(
    [sys.executable, "-m", "pip", "install", "-q", "unsloth"],
)
subprocess.check_call(
    [
        sys.executable,
        "-m",
        "pip",
        "install",
        "-q",
        "--no-deps",
        "trl",
        "peft",
        "accelerate",
        "bitsandbytes",
    ],
)

import torch
from datasets import load_dataset
from trl import SFTConfig, SFTTrainer
from unsloth import FastLanguageModel, is_bfloat16_supported

print(
    f"PyTorch CUDA: {torch.cuda.get_device_name(0)}, bf16={is_bfloat16_supported()}",
    flush=True,
)

max_seq_length = 2048
model, tokenizer = FastLanguageModel.from_pretrained(
    model_name="Qwen/Qwen2.5-1.5B-Instruct",
    max_seq_length=max_seq_length,
    dtype=None,
    load_in_4bit=True,
)

model = FastLanguageModel.get_peft_model(
    model,
    r=16,
    target_modules=[
        "q_proj",
        "k_proj",
        "v_proj",
        "o_proj",
        "gate_proj",
        "up_proj",
        "down_proj",
    ],
    lora_alpha=32,
    lora_dropout=0,
    bias="none",
    use_gradient_checkpointing="unsloth",
    random_state=42,
)

print("=== 3. Loading dataset ===", flush=True)
dataset = load_dataset("json", data_files="/content/auramate_dataset.jsonl", split="train")


def format_prompts(examples):
    texts = [
        tokenizer.apply_chat_template(msgs, tokenize=False, add_generation_prompt=False)
        for msgs in examples["messages"]
    ]
    return {"text": texts}


dataset = dataset.map(format_prompts, batched=True)
print(f"Dataset size: {len(dataset)}", flush=True)

print("=== 4. Training SFTTrainer ===", flush=True)
trainer = SFTTrainer(
    model=model,
    processing_class=tokenizer,
    train_dataset=dataset,
    args=SFTConfig(
        dataset_text_field="text",
        max_length=max_seq_length,
        per_device_train_batch_size=4,
        gradient_accumulation_steps=4,
        warmup_steps=10,
        num_train_epochs=2,
        learning_rate=2e-4,
        fp16=not is_bfloat16_supported(),
        bf16=is_bfloat16_supported(),
        logging_steps=5,
        optim="adamw_8bit",
        weight_decay=0.01,
        lr_scheduler_type="cosine",
        seed=42,
        output_dir="/content/outputs",
        report_to="none",
    ),
)

trainer_stats = trainer.train()
print(f"FINAL_TRAINING_LOSS={trainer_stats.training_loss:.6f}", flush=True)

print("=== 5. Quick Validation ===", flush=True)
FastLanguageModel.for_inference(model)
test_prompts = [
    [
        {
            "role": "system",
            "content": (
                "Tu es AuraMate, le moteur de recherche sémantique d'AuraMail. "
                "Convertis la requête utilisateur en un objet JSON strict exploitable par SQLite, "
                "sans aucun texte autour. Clés obligatoires : "
                "has_attachment (bool|null), keywords (list[str]), attachment_keywords (list[str]), "
                "file_extensions (list[str]), sender_hint (str|null), date_range (str|null)."
            ),
        },
        {
            "role": "user",
            "content": "Donne-moi les mails contenant les pièces jointes d'une inscription",
        },
    ],
    [
        {
            "role": "system",
            "content": (
                "Tu es AuraMate, l'assistant de synthèse d'AuraMail. "
                "Résume le fil de discussion de manière concise et structurée avec : "
                "Points clés, Décisions, et Actions attendues."
            ),
        },
        {
            "role": "user",
            "content": (
                "Résume ce fil de discussion :\n\n"
                "De: Alice | Sujet: Démo client\nOn décale la démo à jeudi 15h ?\n"
                "---\nDe: Bob\nOK pour jeudi 15h, je prépare les slides."
            ),
        },
    ],
]

for msgs in test_prompts:
    inputs = tokenizer.apply_chat_template(
        msgs, tokenize=True, add_generation_prompt=True, return_tensors="pt"
    ).to("cuda")
    out = model.generate(input_ids=inputs, max_new_tokens=256, temperature=0.2)
    print(tokenizer.decode(out[0][inputs.shape[1]:], skip_special_tokens=True), flush=True)
    print("=" * 40, flush=True)

print("=== 6. Exporting GGUF Q4_K_M ===", flush=True)
os.makedirs("/content/auramate_gguf", exist_ok=True)
model.save_pretrained_gguf("/content/auramate_gguf", tokenizer, quantization_method="q4_k_m")

gguf_files = glob.glob("/content/auramate_gguf/*Q4_K_M*.gguf") + glob.glob("/content/*Q4_K_M*.gguf")
target_gguf = "/content/auramate_gguf/auramate-v1-Q4_K_M.gguf"
if gguf_files and gguf_files[0] != target_gguf:
    shutil.copy(gguf_files[0], target_gguf)

modelfile_content = (
    "FROM ./auramate-v1-Q4_K_M.gguf\n"
    "PARAMETER num_ctx 2048\n"
    "PARAMETER temperature 0.3\n"
    "PARAMETER top_p 0.9\n"
    'SYSTEM "Tu es AuraMate, l\'assistant IA local d\'AuraMail."\n'
)
with open("/content/auramate_gguf/Modelfile", "w") as f:
    f.write(modelfile_content)

print("=== 7. Output files ===", flush=True)
for fn in sorted(os.listdir("/content/auramate_gguf")):
    p = os.path.join("/content/auramate_gguf", fn)
    print(f"{fn}: {os.path.getsize(p)} bytes", flush=True)
