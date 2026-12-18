import { LLMProvider } from './types';
import { GeminiAdapter } from './adapters/gemini-adapter';
import { GPTAdapter } from './adapters/gpt-adapter';
import { QwenAdapter } from './adapters/qwen-adapter';
import { DeepSeekAdapter } from './adapters/deepseek-adapter';
import { KimiAdapter } from './adapters/kimi-adapter';
import { FallbackAdapter } from './adapters/fallback-adapter';
import { createClient } from '@supabase/supabase-js';

export type ProviderType = 'gemini' | 'gpt' | 'qwen' | 'deepseek' | 'kimi';

// FIX-INF-008: normalizeApiKey — direct validation, no obfuscation/reversal
function normalizeApiKey(key: string | undefined): string {
  if (!key) return '';
  const trimmed = key.trim();
  // Direct validation — no obfuscation
  if (trimmed.startsWith('AIza') || trimmed.startsWith('sk-')) return trimmed;
  return trimmed; // Return as-is for other key formats
}

// Create a minimal client to fetch keys if needed
// This should only be used on the server side
const getSupabaseServer = () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
};

// ADNEGOCIO-GW-F6A-001: lectura de claves vía RPC certificado `get_ai_api_key/2`
// (descifra con vault server-side, permitido a service_role). Reemplaza la
// lectura histórica de la columna `api_key`, INEXISTENTE en el esquema vivo
// (la columna real es `api_key_encrypted` bytea): la vía anterior fallaba
// siempre (PGRST204 → data null) y degradaba en silencio a las claves de
// entorno, dejando inútiles las claves guardadas por los usuarios.
async function getAiApiKey(
  supabase: ReturnType<typeof getSupabaseServer>,
  userId: string | null,
  provider: string,
): Promise<string | null> {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.rpc('get_ai_api_key', {
      p_user_id: userId,
      p_provider: provider,
    });
    if (error) return null;
    const key = typeof data === 'string' ? data.trim() : '';
    return key || null;
  } catch {
    return null;
  }
}

export async function getLLMProviderWithUserKey(userId: string, type?: string, forcedApiKey?: string): Promise<LLMProvider> {
  const providerType = (type || process.env.LLM_PROVIDER || 'gemini').toLowerCase();
  const providers: LLMProvider[] = [];

  // 1. Add requested provider (forced key or DB key)
  let initialKey = normalizeApiKey(forcedApiKey);
  if (!initialKey && userId) {
    const supabase = getSupabaseServer();
    const dbKey = await getAiApiKey(supabase, userId, providerType);
    if (dbKey) {
      initialKey = normalizeApiKey(dbKey);
    }
  }

  const mainProvider = getLLMProvider(providerType, initialKey);
  if (initialKey) {
    providers.push(mainProvider);
  }

  // 2. Add fallbacks from active user keys
  if (userId) {
    const supabase = getSupabaseServer();
    if (supabase) {
      // GW-F6A-001: solo los proveedores (metadatos); la clave via RPC certificado.
      const { data } = await supabase
        .from('ai_api_keys')
        .select('provider')
        .eq('user_id', userId)
        .eq('is_active', true)
        .neq('provider', providerType); // Avoid duplicates

      if (data) {
        for (const k of data) {
          const key = await getAiApiKey(supabase, userId, k.provider);
          if (key) providers.push(getLLMProvider(k.provider, normalizeApiKey(key)));
        }
      }
    }
  }

  // 3. If no user keys, try fallback options
  if (providers.length === 0) {
    // A. System Fallback: Global system key in DB
    const supabase = getSupabaseServer();
    if (supabase) {
      // GW-F6A-001: solo los proveedores (metadatos); la clave via RPC certificado.
      const { data } = await supabase
        .from('ai_api_keys')
        .select('provider')
        .is('user_id', null)
        .eq('is_active', true)
        .limit(2); // Try to get at least 2 if available

      if (data) {
        for (const d of data) {
          const key = await getAiApiKey(supabase, null, d.provider);
          if (key) providers.push(getLLMProvider(d.provider, normalizeApiKey(key)));
        }
      }
    }

    // B. Infrastructure Fallback: Environment Variables (Vercel/Hosting)
    if (process.env.DEEPSEEK_API_KEY) {
      providers.push(getLLMProvider('deepseek', normalizeApiKey(process.env.DEEPSEEK_API_KEY)));
    }
    if (process.env.GOOGLE_API_KEY) {
      providers.push(getLLMProvider('gemini', normalizeApiKey(process.env.GOOGLE_API_KEY)));
    }
    if (process.env.OPENAI_API_KEY) {
      providers.push(getLLMProvider('gpt', normalizeApiKey(process.env.OPENAI_API_KEY)));
    }

    // C. Emergency Last Resort: Emergency Environment Variable
    if (process.env.EMERGENCY_GOOGLE_API_KEY) {
      providers.push(getLLMProvider('gemini', normalizeApiKey(process.env.EMERGENCY_GOOGLE_API_KEY)));
    }
  }

  // If still no keys, return the main provider (will use env defaults or throw)
  if (providers.length === 0) {
    return mainProvider;
  }

  return new FallbackAdapter(providers);
}

export function getLLMProvider(type?: string, apiKey?: string): LLMProvider {
  const providerType = (type || process.env.LLM_PROVIDER || 'gemini').toLowerCase();
  const normalizedKey = normalizeApiKey(apiKey);

  switch (providerType) {
    case 'gpt':
      return new GPTAdapter(
        normalizedKey,
        process.env.OPENAI_MODEL || 'gpt-4o'
      );
    case 'qwen':
      return new QwenAdapter(
        normalizedKey,
        process.env.QWEN_MODEL || 'qwen-turbo'
      );
    case 'deepseek':
      return new DeepSeekAdapter(
        normalizedKey,
        process.env.DEEPSEEK_MODEL || 'deepseek-chat'
      );
    case 'kimi':
      return new KimiAdapter(
        normalizedKey,
        process.env.KIMI_MODEL || 'moonshot-v1-8k'
      );
    case 'gemini':
    default:
      return new GeminiAdapter(
        normalizedKey,
        process.env.GEMINI_MODEL || 'gemini-2.5-flash'
      );
  }
}
