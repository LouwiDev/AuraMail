import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Icon } from '../coolicons';
import {
  type AiSettings,
  type AiConnectionStatus,
  type HarnessDatasetItem,
  readAiSettings,
  saveAiSettings,
} from '../types';

export const AiSettingsTab: React.FC = () => {
  const [settings, setSettings] = useState<AiSettings>(readAiSettings());
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [testing, setTesting] = useState<boolean>(false);
  const [testResult, setTestResult] = useState<AiConnectionStatus | null>(null);

  useEffect(() => {
    invoke<AiSettings>('get_ai_settings')
      .then((s) => {
        setSettings(s);
      })
      .catch(() => {});
  }, []);

  const handleProviderChange = (provider: string) => {
    let endpointUrl = settings.endpointUrl;
    let modelName = settings.modelName;
    const lowerModel = modelName.trim().toLowerCase();

    if (provider === 'ollama') {
      if (!endpointUrl || endpointUrl.includes('8080')) {
        endpointUrl = 'http://localhost:11434';
      }
      if (
        !lowerModel ||
        ['qwen', 'llama', 'mistral', 'gemma', 'phi', 'deepseek'].some((prefix) =>
          lowerModel.includes(prefix),
        )
      ) {
        modelName = 'auramate-v1';
      }
    } else if (provider === 'auramate_container') {
      if (!endpointUrl || endpointUrl.includes('11434')) {
        endpointUrl = 'http://localhost:8080/v1';
      }
      if (!modelName || modelName.includes('gemma')) {
        modelName = 'auramate-fr';
      }
    }

    setSettings({
      ...settings,
      provider,
      endpointUrl,
      modelName,
      triageModel: 'auradecision-v3',
    });
    setTestResult(null);
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await invoke<AiConnectionStatus>('ai_test_connection', { settings });
      setTestResult(res);
      if (res.ok && res.availableModels.length > 0 && !res.availableModels.includes(settings.modelName)) {
        if (settings.provider === 'ollama') {
          const auramateModel = res.availableModels.find((m) =>
            m.trim().toLowerCase().startsWith('auramate-v1'),
          );
          if (auramateModel) {
            setSettings((prev) => ({ ...prev, modelName: auramateModel }));
          }
        } else {
          setSettings((prev) => ({ ...prev, modelName: res.availableModels[0] }));
        }
      }
    } catch (e) {
      setTestResult({
        ok: false,
        provider: settings.provider,
        endpointUrl: settings.endpointUrl,
        modelName: settings.modelName,
        latencyMs: 0,
        message: `Erreur: ${e instanceof Error ? e.message : String(e)}`,
        availableModels: [],
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = () => {
    saveAiSettings(settings);
    invoke('save_ai_settings', { settings })
      .then(() => {
        setStatusMsg('Paramètres enregistrés avec succès !');
        setTimeout(() => setStatusMsg(''), 3500);
      })
      .catch((err) => {
        setStatusMsg(`Erreur : ${err}`);
      });
  };

  const handleExportHarness = async () => {
    try {
      const data = await invoke<HarnessDatasetItem[]>('export_harness_dataset');
      const jsonl = data.map((item) => JSON.stringify(item)).join('\n');
      const blob = new Blob([jsonl], { type: 'application/jsonl' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'auramate_harness_dataset.jsonl';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      // ignore errors
    }
  };

  return (
    <div className="setting-detail-card ai-settings-tab">
      <h3>Configuration Aura Copilot & IA</h3>
      <p className="detail-copy">
        Configurez votre moteur d'IA local (Ollama) ou conteneur pour le triage automatique, la recherche intelligente et le copilot.
      </p>

      <div style={{ display: 'grid', gap: 14, marginTop: 16 }}>
        <label>
          <b>Fournisseur d'IA :</b>
          <select
            className="aura-native-select"
            aria-label="Fournisseur d’IA"
            value={settings.provider}
            onChange={(e) => handleProviderChange(e.target.value)}
          >
            <option value="ollama">Ollama Local (Recommandé - Ultra rapide & Privé)</option>
            <option value="auramate_container">AuraMate Conteneur Docker (local/distant)</option>
            <option value="openai_compatible">Compatible OpenAI / VLLM / LM Studio</option>
            <option value="claude">Anthropic Claude API</option>
            <option value="rules_only">Règles Strictes Uniquement (Sans LLM / Hors-ligne)</option>
          </select>
        </label>

        <label>
          <b>Modèle IA :</b>
          {testResult && testResult.availableModels.length > 0 ? (
            <select
              className="aura-native-select"
              value={settings.modelName}
              onChange={(e) => setSettings({ ...settings, modelName: e.target.value })}
            >
              {testResult.availableModels.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              value={settings.modelName}
              onChange={(e) => setSettings({ ...settings, modelName: e.target.value })}
              placeholder={settings.provider === 'ollama' ? 'auramate-v1' : 'auramate-v1'}
            />
          )}
        </label>

        <label>
          <b>URL du serveur / endpoint :</b>
          <input
            type="text"
            value={settings.endpointUrl}
            onChange={(e) => setSettings({ ...settings, endpointUrl: e.target.value })}
            placeholder={settings.provider === 'ollama' ? 'http://localhost:11434' : 'http://localhost:8080/v1'}
          />
        </label>

        {settings.provider !== 'ollama' && settings.provider !== 'rules_only' && (
          <label>
            <b>Clé API (si requise) :</b>
            <input
              type="password"
              value={settings.apiKey}
              onChange={(e) => setSettings({ ...settings, apiKey: e.target.value })}
              placeholder="Optionnel pour serveurs locaux, requis pour Cloud"
            />
          </label>
        )}

        <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })}
          />
          <span>Activer les fonctionnalités d'IA (Triage intelligent, recherche et Copilot)</span>
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            type="checkbox"
            checked={settings.backgroundDaemon}
            onChange={(e) => setSettings({ ...settings, backgroundDaemon: e.target.checked })}
          />
          <span>Triage automatique en tâche de fond (Mode Daemon)</span>
        </label>

        {/* Test Connection Button & Status */}
        <div style={{ padding: '12px', background: 'var(--theme-raised, #f8fafc)', borderRadius: 8, border: '1px solid var(--theme-border, #e2e8f0)', marginTop: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>État de la connexion IA</span>
            <button
              type="button"
              className="settings-secondary-action"
              onClick={handleTestConnection}
              disabled={testing}
              style={{ fontSize: 12, padding: '4px 12px', display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              {testing ? 'Test en cours…' : (
                <>
                  <Icon name="zap" size={13} />
                  <span>Tester la connexion</span>
                </>
              )}
            </button>
          </div>

          {testResult && (
            <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: testResult.ok ? '#10b981' : '#ef4444',
                  display: 'inline-block',
                }}
              />
              <span style={{ color: testResult.ok ? '#10b981' : '#ef4444', fontWeight: 600 }}>
                {testResult.message}
              </span>
              {testResult.ok && testResult.latencyMs > 0 && (
                <span style={{ opacity: 0.7 }}>({testResult.latencyMs} ms)</span>
              )}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 12, marginTop: 16 }}>
          <button className="onboarding-primary compact-primary" onClick={handleSave}>
            Enregistrer les paramètres
          </button>
          <button
            type="button"
            className="settings-secondary-action"
            onClick={handleExportHarness}
          >
            Exporter le dataset Harness² (JSONL)
          </button>
        </div>

        {statusMsg && (
          <div style={{ color: '#10b981', fontWeight: 'bold', marginTop: 8 }}>{statusMsg}</div>
        )}
      </div>
    </div>
  );
};
