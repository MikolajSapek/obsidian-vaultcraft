// Reader-friendly labels for intake values. The value sent to the engine never changes. No DOM.
const LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  depth: { standard: 'Standard', lean: 'Lean', thorough: 'Thorough' },
  templates: {
    'Yes both': 'Lecture and concept templates',
    'Lecture only': 'Lecture template only',
    'Concept only': 'Concept template only',
    'No free format': 'Free format',
  },
  styles: { ELI5: 'Simple explanations' },
};

export function optionLabel(field: string, value: string): string {
  return LABELS[field]?.[value] ?? value;
}
