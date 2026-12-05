import { startTransition, type FormEvent } from "react";

/**
 * onSubmit for a useActionState form that keeps what the user typed.
 * React 19 resets a form after its `action` prop runs, even when the action
 * returns an error, so a GSTIN typo wiped the whole form. Submitting here
 * instead skips that reset; forms that should clear on success reset
 * themselves.
 */
export function keepValues(action: (formData: FormData) => void) {
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    startTransition(() => action(formData));
  };
}

/** Largest value a numeric(12,2) money column holds: ₹9,99,99,99,999.99. */
export const NUMERIC_12_2_MAX = 9_999_999_999.99;
