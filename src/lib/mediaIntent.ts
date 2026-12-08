import type {
  AiImageAspectRatio,
  AiImageCount,
  AiImageStyleId,
  AiVideoAspectRatio,
  PdfDocumentType,
} from '../types/luc';

export interface DetectedChatMediaIntent {
  kind: 'text' | 'diagram' | 'image' | 'video' | 'pdf';
  inferredImageStyle?: AiImageStyleId;
  inferredImageAspect?: AiImageAspectRatio;
  inferredImageCount?: AiImageCount;
  inferredVideoAspect?: AiVideoAspectRatio;
  inferredDocumentType?: PdfDocumentType;
}

const DIAGRAM_NOUNS =
  /\b(diagrama|esquema|fluxograma|organograma|infogr[aá]fico|mapa\s+(?:conce[pt]tual|mental)|estrutura\s+molecular|flowchart|mind\s*map|diagram)\b/i;

const EXPLANATION_OR_CODE_GUARD =
  /^(?:como|o\s+que\s+[eé]|qual\s+[eé]|quais\s+s[aã]o|por\s*que|porque|explica|explicar|ensina|ajuda-me\s+a\s+entender|analisa|analisar|resume|resumir|descreve|descrever|traduz|traduzir|transcreve|transcrever|how\s+do|how\s+to|what\s+is|why\s+|explain|analyze|analyse|summarize|describe|translate|transcribe|write\s+(?:a\s+)?(?:function|code|script|component|api|caption|summary|description)|implementa\s+(?:uma\s+)?(?:api|fun[çc][aã]o|componente|rota)|escreve\s+(?:um\s+)?(?:c[oó]digo|texto|resumo|artigo|roteiro|gui[aã]o)|cria\s+(?:uma?\s+)?(?:legenda|resumo|descri[çc][aã]o|texto|roteiro|gui[aã]o|t[ií]tulo|prompt|lista|tabela|plano))/i;

const TEXT_DELIVERABLE_GUARD =
  /\b(?:legenda|legendas|resumo|resumos|descri[çc][aã]o|descri[çc][oõ]es|t[ií]tulo|t[ií]tulos|hashtag|hashtags|roteiro|gui[aã]o|artigo|ensaio|reda[çc][aã]o|poema|hist[oó]ria|conto|prompt|prompts|c[oó]digo|html|css|svg|json|sql|tabela|lista|caption|captions|summary|description|script|article|essay|story|poem|code)\b/i;

const TEXT_ABOUT_MEDIA_GUARD =
  /\b(?:legenda|legendas|prompt|prompts|descri[çc][aã]o|t[ií]tulo|hashtag|roteiro|gui[aã]o|caption|description|title)\s+(?:para|da|de|do|about|for)\s+(?:esta\s+|essa\s+|uma?\s+|a\s+|o\s+)?(?:imagem|foto|fotografia|v[ií]deo|image|photo|video)\b/i;

const EXPLICIT_MEDIA_REQUEST_VERB =
  /^(?:por\s+favor[,]?\s*|please[,]?\s*)?(?:gera(?:-me)?|gerar|cria(?:-me)?|criar|desenha(?:-me)?|desenhar|faz(?:-me)?|fazer|produz(?:-me)?|produzir|pinta(?:-me)?|pintar|ilustra(?:-me)?|ilustrar|renderiza(?:-me)?|renderizar|generate|create|draw|make|paint|render|illustrate|crea|crear|genera|dibuja)\b/i;

const NEGATED_INTENT_GUARD =
  /\b(n[aã]o\s+(?:cries|geres|fa[çc]as|desenhes|produzas)|don't\s+(?:create|generate|make|draw)|no\s+(?:generes|crees)|ne\s+(?:cr[eé]e|g[eé]n[eè]re)\s+pas)\b/i;

const PDF_TRIGGERS =
  /\b(gera|gerar|cria|criar|faz|fazer|produz|produzir|exporta|exportar|prepara|preparar|elabora|elaborar|escreve|escrever|monta|montar|generate|create|make|export|prepare|write|crea|crear|genera|g[eé]n[eè]re|cr[eé]e)\b[\s\S]{0,60}\b(pdf|documento\s+pdf|ficheiro\s+pdf|arquivo\s+pdf|trabalho\s+acad[eéê]mico\s+em\s+pdf|relat[oó]rio\s+em\s+pdf)\b|\bem\s+pdf\b|\bcomo\s+pdf\b|\bpara\s+pdf\b/i;

const DIRECT_PDF_PREFIX =
  /^(?:pdf|documento\s+pdf|trabalho\s+em\s+pdf|relat[oó]rio\s+pdf)\s+(?:de|da|do|sobre|com|of|about|:)/i;

const VIDEO_TRIGGERS =
  /\b(gera|gerar|cria|criar|faz|fazer|produz|produzir|anima|animar|transforma\s+em|generate|create|make|render|crea|crear|g[eé]n[eè]re|cr[eé]e)\b[\s\S]{0,45}\b(v[ií]deo|v[ií]deos|anima[çc][aã]o|anima[çc][oõ]es|clip|clipe|video|videos|animation|vid[eé]o|vid[eé]os)\b/i;

const DIRECT_VIDEO_PREFIX =
  /^(?:v[ií]deo|clipe|anima[çc][aã]o|video|vid[eé]o)\s+(?:de|da|do|sobre|com|of|about|:)/i;

const IMAGE_TRIGGERS =
  /\b(gera|gerar|cria|criar|desenha|desenhar|faz|fazer|produz|produzir|pinta|pintar|ilustra|ilustrar|renderiza|renderizar|generate|create|draw|make|paint|render|illustrate|crea|crear|genera|dibuja|g[eé]n[eè]re|cr[eé]e|dessine)\b[\s\S]{0,48}\b(imagem|imagens|foto|fotografia|fotografias|retrato|paisagem|ilustra[çc][aã]o|ilustra[çc][oõ]es|desenho|arte|pintura|cen[aá]rio|cena|render|p[oô]ster|capa|image|images|photo|photograph|portrait|illustration|artwork|drawing|picture|imagen|im[aá]genes|dibujo)\b/i;

const DIRECT_IMAGE_PREFIX =
  /^(?:imagem|foto|fotografia|retrato|ilustra[çc][aã]o|desenho|arte|image|photo|portrait|illustration)\s+(?:de|da|do|sobre|com|realista|cinematogr[aá]fica|em\s+3d|anime|of|about|:)/i;

function inferDocumentType(text: string): PdfDocumentType {
  const lower = text.toLowerCase();
  if (
    /\b(acad[eéê]mic[oa]?s?|monografia|tese|disserta[çc][aã]o|artigo\s+cient[ií]fico|trabalho\s+escolar|universit[aá]ri[oa]?s?|academic|thesis|research\s+paper)\b/.test(
      lower
    )
  ) {
    return 'academic';
  }
  if (
    /\b(relat[oó]rio|an[aá]lise|balan[çc]o|auditoria|report|whitepaper|business\s+plan|plano\s+de\s+neg[oó]cio)\b/.test(
      lower
    )
  ) {
    return 'report';
  }
  if (
    /\b(resumo|s[ií]ntese|apontamento|ficha\s+de\s+estudo|guia\s+r[aá]pido|summary|study\s+notes)\b/.test(
      lower
    )
  ) {
    return 'summary';
  }
  return 'general';
}

function inferImageStyle(text: string): AiImageStyleId | undefined {
  const lower = text.toLowerCase();
  if (/\banime\b|\bmang[aá]\b/.test(lower)) return 'anime';
  if (/\b3d\b|\brender(?:iza[çc][aã]o)?\s*3d\b|\bpixar\b|\bisom[eé]tric/.test(lower)) {
    return '3d-render';
  }
  if (/\barquitetura\b|\bedif[ií]cio\b|\bfachada\b|\binteriores\b/.test(lower)) {
    return 'architecture';
  }
  if (/\bcinematogr[aá]fic[ao]?s?\b|\bcinema\b|\bfilme\b|\bcinematic\b/.test(lower)) {
    return 'cinematic';
  }
  if (/\bretratos?\b|\bportraits?\b/.test(lower)) return 'portrait';
  if (/\bdesenhos?\b|\bilustra[çc][aãoõ]e?s?\b|\baquarela\b|\bpinturas?\b|\bcartoon\b/.test(lower)) {
    return 'illustration';
  }
  if (/\barte\s+digital\b|\bdigital\s+art\b|\bconceitual\b/.test(lower)) {
    return 'digital-art';
  }
  if (/\brealistas?\b|\bfotorrealistas?\b|\bfoto(?:grafia)?s?\b|\bphotos?\b|\brealistic\b/.test(lower)) {
    return 'photorealistic';
  }
  return undefined;
}

function inferImageAspect(text: string): AiImageAspectRatio | undefined {
  const lower = text.toLowerCase();
  if (/\bvertical\b|\b9:16\b|\bstor(?:y|ies)\b|\breels\b|\bretrato\s+vertical\b/.test(lower)) {
    return '9:16';
  }
  if (/\bhorizontal\b|\b16:9\b|\bwidescreen\b|\bwallpaper\b|\bpaisagem\b/.test(lower)) {
    return '16:9';
  }
  if (/\bquadrad[ao]\b|\b1:1\b/.test(lower)) {
    return '1:1';
  }
  return undefined;
}

function inferImageCount(text: string): AiImageCount {
  const lower = text.toLowerCase();
  if (
    /\b(?:4|quatro|four)\s+(?:imagens|fotos|varia[çc][oõ]es|ilustra[çc][oõ]es|op[çc][oõ]es|images|photos)\b/.test(
      lower
    )
  ) {
    return 4;
  }
  if (
    /\b(?:2|duas|dois|two)\s+(?:imagens|fotos|varia[çc][oõ]es|ilustra[çc][oõ]es|op[çc][oõ]es|images|photos)\b/.test(
      lower
    )
  ) {
    return 2;
  }
  return 1;
}

function inferVideoAspect(text: string): AiVideoAspectRatio | undefined {
  const lower = text.toLowerCase();
  if (/\bvertical\b|\b9:16\b|\bstor(?:y|ies)\b|\breels\b|\btiktok\b|\bshorts\b/.test(lower)) {
    return '9:16';
  }
  if (/\bhorizontal\b|\b16:9\b|\bwidescreen\b|\bcinema\b/.test(lower)) {
    return '16:9';
  }
  return undefined;
}

export function detectChatMediaIntent(text: string): DetectedChatMediaIntent {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length < 4) {
    return { kind: 'text' };
  }

  if (NEGATED_INTENT_GUARD.test(trimmed)) {
    return { kind: 'text' };
  }

  if (PDF_TRIGGERS.test(trimmed) || DIRECT_PDF_PREFIX.test(trimmed)) {
    if (!/^(?:o\s+que\s+[eé]|what\s+is|como\s+abrir|how\s+to\s+open)/i.test(trimmed)) {
      return {
        kind: 'pdf',
        inferredDocumentType: inferDocumentType(trimmed),
      };
    }
  }

  if (EXPLANATION_OR_CODE_GUARD.test(trimmed) || TEXT_ABOUT_MEDIA_GUARD.test(trimmed)) {
    return { kind: 'text' };
  }

  const hasExplicitVisualVerb = EXPLICIT_MEDIA_REQUEST_VERB.test(trimmed);
  if (!hasExplicitVisualVerb && TEXT_DELIVERABLE_GUARD.test(trimmed)) {
    return { kind: 'text' };
  }

  if (DIAGRAM_NOUNS.test(trimmed)) {
    return { kind: 'diagram' };
  }

  if (VIDEO_TRIGGERS.test(trimmed) || DIRECT_VIDEO_PREFIX.test(trimmed)) {
    return {
      kind: 'video',
      inferredVideoAspect: inferVideoAspect(trimmed),
    };
  }

  if (IMAGE_TRIGGERS.test(trimmed) || DIRECT_IMAGE_PREFIX.test(trimmed)) {
    return {
      kind: 'image',
      inferredImageStyle: inferImageStyle(trimmed),
      inferredImageAspect: inferImageAspect(trimmed),
      inferredImageCount: inferImageCount(trimmed),
    };
  }

  return { kind: 'text' };
}
