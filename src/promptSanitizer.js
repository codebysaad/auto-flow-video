/**
 * Proactive & reactive prompt sanitizer/adapter for Google Flow (Veo / Omni).
 * Avoids common false-positive safety & IP filter rejections (trademarked studio names,
 * explicit minor-age + bedroom/physical touch triggers, or overly long prompts)
 * while keeping character consistency, camera direction, and Indonesian dialogue intact.
 */

const SAFE_REPLACEMENTS = [
  // Replace trademarked studio names that frequently trigger IP/policy blocks
  [/\b3D\s+Pixar-style\b/gi, '3D animated family feature-film style'],
  [/\bPixar-style\b/gi, 'stylized 3D animated'],
  [/\bPixar\b/gi, 'stylized 3D CGI'],
  [/\bDisney-style\b/gi, 'warm 3D storybook animated'],
  [/\bDisney\b/gi, 'storybook CGI'],
  [/\bDreamWorks\b/gi, 'expressive 3D animated'],

  // Soften explicit minor-age phrasings that often false-trigger automated child classifiers
  [/\b7-year-old\s+Indonesian\s+boy\b/gi, 'cheerful young Indonesian animated boy character'],
  [/\b7-year-old\s+boy('s)?\b/gi, 'young animated boy character'],
  [/\b7-year-old\b/gi, 'young elementary-age animated'],
  [/\b34-year-old\s+Indonesian\s+mother\b/gi, 'gentle Indonesian animated mother character'],
  [/\b34-year-old\b/gi, 'adult'],
  [/\b36-year-old\s+Indonesian\s+father\b/gi, 'kind Indonesian animated father character'],
  [/\b36-year-old\b/gi, 'adult'],

  // Soften bedroom / physical-contact / bodily descriptors that sometimes trip overly strict filters
  [/\bin\s+bed\b/gi, 'in his cozy room'],
  [/\bon\s+his\s+bed\b/gi, 'in his cozy study corner'],
  [/\bon\s+the\s+bed\b/gi, 'in the cozy room'],
  [/\bclimbs\s+gently\s+off\s+the\s+mattress\b/gi, 'stands up gently'],
  [/\bclimbs\s+out\s+of\s+bed\b/gi, 'walks gently toward the doorway'],
  [/\bblue\s+star(-patterned)?\s+(cotton\s+)?pajamas\b/gi, 'cozy blue star-patterned home shirt and trousers'],
  [/\bpajamas\b/gi, 'cozy home outfit'],
  [/\bkisses\s+the\s+back\s+of\s+it\s+respectfully\b/gi, 'bows his head respectfully toward her hand in traditional Indonesian salim greeting'],
  [/\bkisses\s+Ayah's\s+hand\s+respectfully\b/gi, 'greets Ayah respectfully with traditional Indonesian salim'],
  [/\bkissing\s+([^\.,;]+?)\s+hand\b/gi, 'respectfully greeting $1 hand in traditional salim'],
  [/\bwipes\s+a\s+bit\s+of\s+tiredness\s+from\s+her\s+forehead\b/gi, 'pauses with a gentle patient breath'],
  [/\bwipes\s+her\s+forehead\b/gi, 'pauses gently'],
  [/\bcheeks\s+pressed\s+gently\s+together\b/gi, 'smiling brightly side by side'],
];

export function sanitizePromptLevel1(promptText) {
  let out = String(promptText || '');
  for (const [pattern, replacement] of SAFE_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Level 2 compact rewrite: extracts Indonesian quoted dialogue(s) and builds
 * a concise, filter-friendly <600-char prompt if Level 1 still fails to generate.
 */
export function condensePromptLevel2(promptText, scene = {}) {
  const sanitized = sanitizePromptLevel1(promptText);

  // Preserve quoted Indonesian dialogue segments
  const quotes = [];
  const quoteRegex = /"([^"]{3,260})"/g;
  let m;
  while ((m = quoteRegex.exec(sanitized)) !== null) {
    quotes.push(`"${m[1]}"`);
  }

  // Extract Setting & Action clauses briefly if present
  const settingMatch = sanitized.match(/Setting\s*&\s*Time:\s*([^\.]+)\./i);
  const actionMatch = sanitized.match(/Action\s*&\s*Expression:\s*([^\.]+(?:\.[^\.]+)?)\./i);

  const settingPart = settingMatch
    ? settingMatch[1].trim()
    : 'Warm cozy Indonesian family home interior, soft natural storybook lighting';
  const actionPart = actionMatch
    ? actionMatch[1].trim()
    : `${scene.title || 'Warm family moment'}, expressive friendly animated gestures`;
  const cameraPart = scene.camera || 'Smooth medium shot';
  const dialoguePart =
    quotes.length > 0
      ? `Clear expressive Indonesian voice speaking naturally: ${quotes.join(' then ')}.`
      : 'Gentle natural ambient sounds, no spoken dialogue.';

  return `${cameraPart}. ${settingPart}. Stylized 3D animated Indonesian family characters: ${actionPart}. ${dialoguePart} Warm heartwarming 3D animated feature-film aesthetic, smooth textures, shallow depth of field, natural foley only, no background music.`
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Chooses the adapted prompt for a given retry attempt (1-based).
 * attempt 0 = original (or lightly pre-sanitized if user enabled auto-sanitize)
 * attempt 1 = Level 1 full filter-safe sanitization
 * attempt 2+ = Level 2 condensed visual + dialogue prompt
 */
export function adaptPromptForRetry(originalPrompt, attempt, scene = {}) {
  if (attempt <= 0) return originalPrompt;
  if (attempt === 1) {
    const lvl1 = sanitizePromptLevel1(originalPrompt);
    // If original was already identical to lvl1, jump straight to Level 2 condensed
    if (lvl1 === originalPrompt.trim()) {
      return {
        prompt: condensePromptLevel2(originalPrompt, scene),
        strategy: 'Level 2 (Ringkas Visual + Dialog Inti)',
      };
    }
    return {
      prompt: lvl1,
      strategy: 'Level 1 (Pembersihan Kata Pemicu Filter IP/Usia)',
    };
  }
  return {
    prompt: condensePromptLevel2(originalPrompt, scene),
    strategy: 'Level 2 (Ringkas Visual + Dialog Inti <600 Karakter)',
  };
}
