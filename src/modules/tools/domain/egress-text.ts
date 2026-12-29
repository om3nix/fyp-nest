/**
 * Every name and value in a JSON body, one per line. The name detector reads
 * JSON's own punctuation as part of the text around it, and finds places in it.
 */
function bodyTexts(body: string | undefined): string[] {
  if (!body) return [];
  const texts: string[] = [];
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value !== null && typeof value === 'object')
      for (const [key, item] of Object.entries(value)) {
        texts.push(key);
        collect(item);
      }
    else if (typeof value === 'string') texts.push(value);
    else if (value !== null) texts.push(JSON.stringify(value));
  };
  try {
    collect(JSON.parse(body));
  } catch {
    return [body];
  }
  return texts;
}

/**
 * What a request body carries beyond the tool's own definition. A project key
 * its author typed there is not something this call would give away.
 */
export function suppliedTexts(body: string | undefined, template: unknown): string[] {
  const own = new Set(
    bodyTexts(typeof template === 'string' ? template : JSON.stringify(template)).filter(
      (text) => !text.includes('{{'),
    ),
  );
  return bodyTexts(body).filter((text) => !own.has(text));
}
