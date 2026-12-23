/** The word splitter the models were trained with (BERT WordPiece), read from the model's
 * own tokenizer.json. Only the parts these models use are supported; anything else throws,
 * so a changed file fails the start-up check instead of silently reading text wrongly. */
type Step = (text: string) => string;
interface TokenizerFile {
  normalizer: { type: string; normalizers: { type: string; pattern?: { String?: string; Regex?: string }; content?: string }[] };
  pre_tokenizer: { type: string; pattern: { Regex: string }; behavior: string; invert: boolean };
  model: { type: string; unk_token: string; continuing_subword_prefix: string; max_input_chars_per_word: number; vocab: Record<string, number> };
}
/** The file's patterns are Oniguruma: its \w is Unicode, and it escapes quotes. */
function pattern(source: string) {
  let out = '', inClass = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '\\') {
      const next = source[++i];
      if (next === 'w') out += inClass ? '\\p{L}\\p{M}\\p{N}\\p{Pc}' : '[\\p{L}\\p{M}\\p{N}\\p{Pc}]';
      else out += next === "'" || next === '"' ? next : '\\' + next;
      continue;
    }
    if (c === '[') inClass = true; else if (c === ']') inClass = false;
    out += c;
  }
  return new RegExp(out, 'gu');
}

export class Tokenizer {
  private steps: Step[];
  private split: RegExp;
  private vocab: Map<string, number>;
  private unknown: number;
  private prefix: string;
  private maxChars: number;
  readonly cls: number;
  readonly sep: number;
  constructor(file: TokenizerFile) {
    const { normalizer, pre_tokenizer: pre, model } = file;
    if (normalizer.type !== 'Sequence' || pre.type !== 'Split' || pre.behavior !== 'Removed' || !pre.invert || model.type !== 'WordPiece')
      throw new Error('Unsupported tokenizer');
    this.steps = normalizer.normalizers.map((step): Step => {
      if (step.type === 'NFD') return text => text.normalize('NFD');
      if (step.type === 'Lowercase') return text => text.toLowerCase();
      if (step.type === 'StripAccents') return text => text.replace(/\p{M}/gu, '');
      if (step.type === 'Replace' && step.content !== undefined) {
        const { content } = step, from = step.pattern?.Regex !== undefined ? pattern(step.pattern.Regex) : step.pattern?.String;
        if (from) return text => text.replaceAll(from, () => content);
      }
      throw new Error('Unsupported tokenizer');
    });
    this.split = pattern(pre.pattern.Regex);
    this.vocab = new Map(Object.entries(model.vocab));
    this.prefix = model.continuing_subword_prefix;
    this.maxChars = model.max_input_chars_per_word;
    const id = (token: string) => {
      const value = this.vocab.get(token);
      if (value === undefined) throw new Error('Unsupported tokenizer');
      return value;
    };
    this.unknown = id(model.unk_token); this.cls = id('[CLS]'); this.sep = id('[SEP]');
  }
  /** Token ids without the special start and end tokens. Text can never produce those. */
  encode(text: string): number[] {
    const ids: number[] = [];
    for (const step of this.steps) text = step(text);
    for (const [word] of text.matchAll(this.split)) this.word(word, ids);
    return ids;
  }
  private word(word: string, ids: number[]) {
    const chars = [...word], found: number[] = [];
    if (chars.length > this.maxChars) { ids.push(this.unknown); return; }
    for (let start = 0; start < chars.length;) {
      let end = chars.length, id: number | undefined;
      for (; end > start; end--) {
        id = this.vocab.get((start ? this.prefix : '') + chars.slice(start, end).join(''));
        if (id !== undefined) break;
      }
      if (id === undefined) { ids.push(this.unknown); return; }
      found.push(id); start = end;
    }
    ids.push(...found);
  }
}
