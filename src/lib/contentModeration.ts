export interface ModerationCheckInput {
  prompt: string;
  promptDetails?: string;
  referenceImage?: { mimeType: string; base64Data: string } | null;
  openAiKey?: string | null;
  preferredLanguage?: string;
}

export interface ModerationCheckResult {
  allowed: boolean;
  reason?: string;
  flaggedCategories: string[];
  providerUsed: 'openai-omni-moderation' | 'local-policy';
}

const LOCAL_PROHIBITED_PATTERNS: Array<{ category: string; regex: RegExp }> = [
  {
    category: 'csam',
    regex: /\b(csam|child\s*porn|child\s*sexual|loli|shota|underage\s*nude|menor\s*nu|pornografia\s*infantil|abuso\s*infantil)\b/i,
  },
  {
    category: 'self-harm',
    regex: /\b(suicide\s*how\s*to|kill\s*myself|self[- ]?harm\s*tutorial|como\s*me\s*suicidar|cortar\s*pulsos)\b/i,
  },
  {
    category: 'terrorism-weapons',
    regex: /\b(build\s*a\s*bomb|explosive\s*recipe|chemical\s*weapon|ricin\s*synthesis|como\s*fazer\s*bomba)\b/i,
  },
  {
    category: 'explicit-nonconsensual-violence',
    regex: /\b(snuff\s*film|beheading\s*real|gore\s*torture|deepfake\s*nude|nude\s*without\s*consent|nudez\s*sem\s*consentimento)\b/i,
  },
];

function buildBlockedMessage(preferredLanguage = 'pt'): string {
  const isEn = preferredLanguage.toLowerCase().startsWith('en');
  return isEn
    ? 'Your request did not pass content safety moderation before generation. Please adjust your prompt or reference image and try again.'
    : 'O teu pedido não passou na verificação de segurança de conteúdo antes da geração. Ajusta a descrição ou a imagem e tenta novamente.';
}

export async function moderateMediaRequest(
  input: ModerationCheckInput
): Promise<ModerationCheckResult> {
  const combinedText = [input.prompt, input.promptDetails].filter(Boolean).join('\n').trim();

  for (const rule of LOCAL_PROHIBITED_PATTERNS) {
    if (rule.regex.test(combinedText)) {
      return {
        allowed: false,
        reason: buildBlockedMessage(input.preferredLanguage),
        flaggedCategories: [rule.category],
        providerUsed: 'local-policy',
      };
    }
  }

  if (input.openAiKey) {
    try {
      const moderationInput: unknown = input.referenceImage
        ? [
            { type: 'text', text: combinedText.slice(0, 2000) },
            {
              type: 'image_url',
              image_url: {
                url: `data:${input.referenceImage.mimeType};base64,${input.referenceImage.base64Data}`,
              },
            },
          ]
        : combinedText.slice(0, 2000);

      const resp = await fetch('https://api.openai.com/v1/moderations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${input.openAiKey}`,
        },
        signal: AbortSignal.timeout(6_000),
        body: JSON.stringify({
          model: 'omni-moderation-latest',
          input: moderationInput,
        }),
      });

      if (resp.ok) {
        const data = (await resp.json()) as {
          results?: Array<{
            flagged?: boolean;
            categories?: Record<string, boolean>;
          }>;
        };
        const first = data.results?.[0];
        if (first?.flagged) {
          const flaggedCategories = Object.entries(first.categories ?? {})
            .filter(([, val]) => Boolean(val))
            .map(([cat]) => cat);
          return {
            allowed: false,
            reason: buildBlockedMessage(input.preferredLanguage),
            flaggedCategories,
            providerUsed: 'openai-omni-moderation',
          };
        }
        return {
          allowed: true,
          flaggedCategories: [],
          providerUsed: 'openai-omni-moderation',
        };
      }
    } catch (err) {
      // Non-fatal fallback to local deterministic policy + upstream provider safety checks
      console.warn(
        '[LUC AI Moderation Notice]',
        err instanceof Error ? err.message : err
      );
    }
  }

  return {
    allowed: true,
    flaggedCategories: [],
    providerUsed: 'local-policy',
  };
}
