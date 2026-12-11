export interface CustomValue { label: string; value: string }

/** Required fields that are still empty. */
export const missingRequired = (defs: { label: string; required: boolean }[], value: CustomValue[]): string[] =>
  defs.filter((d) => d.required && !value.find((x) => x.label === d.label)?.value.trim()).map((d) => d.label);

/** Empty values are not worth saving. */
export const filledOnly = (value?: CustomValue[]): CustomValue[] => (value ?? []).map((x) => ({ label: x.label, value: x.value.trim() })).filter((x) => x.value);
