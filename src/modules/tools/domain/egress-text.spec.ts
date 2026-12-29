import { suppliedTexts } from './egress-text';

const template = {
  fields: { project: { key: 'KAN' }, summary: '{{title}}', labels: ['{{tag}}'] },
};
const filled = (summary: string, tag = 'new') =>
  JSON.stringify({ fields: { project: { key: 'KAN' }, summary, labels: [tag] } });

describe('suppliedTexts', () => {
  it('leaves out what the tool author typed, and keeps what a call adds', () => {
    expect(suppliedTexts(filled('Ahmed Raza called', 'sara@x.com'), template)).toEqual([
      'Ahmed Raza called',
      'sara@x.com',
    ]);
  });

  it('reads a template written as text', () => {
    expect(suppliedTexts(filled('Printer'), JSON.stringify(template))).toEqual([
      'Printer',
      'new',
    ]);
  });

  it('keeps added numbers and names of fields', () => {
    expect(suppliedTexts('{"phone":3001234567}', { body: '{{all}}' })).toEqual([
      'phone',
      '3001234567',
    ]);
  });

  it('keeps a body it cannot read whole', () => {
    expect(suppliedTexts('hello Ahmed', 'hello {{name}}')).toEqual(['hello Ahmed']);
    expect(suppliedTexts(undefined, undefined)).toEqual([]);
  });
});
