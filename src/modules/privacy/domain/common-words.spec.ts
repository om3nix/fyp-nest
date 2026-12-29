import { isOfficeNoun, withoutCommonWords } from './common-words';
import type { DetectedSpan } from './spans';

const find = (text: string, part: string, source: DetectedSpan['source'] = 'ner') => ({
  entityType: 'PERSON',
  start: text.indexOf(part),
  end: text.indexOf(part) + part.length,
  score: 0.85,
  source,
  recognizer: 'presidio',
});
const kept = (text: string, part: string, source?: DetectedSpan['source']) =>
  withoutCommonWords(text, [find(text, part, source)]).map((span) =>
    text.slice(span.start, span.end),
  );

describe('withoutCommonWords', () => {
  it('releases a phrase made only of everyday words', () => {
    expect(
      kept('policy se jawab nikal k mujhe email krdo', 'jawab nikal k mujhe email krdo'),
    ).toEqual([]);
    expect(kept('CV parho aur batao', 'CV parho aur batao')).toEqual([]);
  });

  it('keeps the name inside a phrase masked', () => {
    expect(kept('ahmed raza ko ticket assign karo', 'ahmed raza ko')).toEqual([
      'ahmed raza',
    ]);
    expect(kept('jawab ahmed ko aur bilal ko bhejo', 'jawab ahmed ko aur bilal')).toEqual([
      'ahmed',
      'bilal',
    ]);
  });

  it('keeps a capitalised word that only looks like an everyday one', () => {
    expect(kept('Email Sara Khan today', 'Sara Khan')).toEqual(['Sara Khan']);
  });

  it('never touches a pattern or deny-list finding', () => {
    expect(kept('jawab do', 'jawab do', 'pattern')).toEqual(['jawab do']);
    expect(kept('jawab do', 'jawab do', 'custom')).toEqual(['jawab do']);
  });

  it('leaves a finding without everyday words exactly as it was', () => {
    const text = 'Ayesha Raza-Khan';
    const span = find(text, text);
    expect(withoutCommonWords(text, [span])).toEqual([span]);
  });

  it('releases only office things from what a tool sends', () => {
    const left = (text: string, part: string) =>
      withoutCommonWords(text, [find(text, part)], isOfficeNoun).map((span) =>
        text.slice(span.start, span.end),
      );
    expect(left('Laptop not turning on', 'Laptop')).toEqual([]);
    expect(left('Laptop Ahmed Raza', 'Laptop Ahmed Raza')).toEqual(['Ahmed Raza']);
    expect(left('sara needs a laptop', 'sara')).toEqual(['sara']);
  });
});
