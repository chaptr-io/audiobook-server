import { type RefObject, useEffect } from 'react';

type ValidatableControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function isValidatableControl(target: EventTarget | null): target is ValidatableControl {
  if (!target || typeof target !== 'object') return false;
  const tagName = (target as { tagName?: unknown }).tagName;
  return (
    (tagName === 'INPUT' || tagName === 'SELECT' || tagName === 'TEXTAREA') &&
    'validity' in target &&
    'setAttribute' in target
  );
}

function isControlUserInvalid(control: ValidatableControl): boolean {
  try {
    if (control.matches(':user-invalid')) {
      return true;
    }
  } catch {
    // Fallback for test DOMs (e.g. happy-dom) that don't support :user-invalid
  }
  return !control.validity.valid;
}

/**
 * Synchronizes `aria-invalid` on form controls with native constraint validation
 * only after user interaction (`blur` or `invalid` event), clearing it on `input`
 * once valid—mirroring the visual `:user-invalid` pseudo-class for screen readers.
 */
export function useFormAriaInvalid(formRef: RefObject<HTMLFormElement | null>): void {
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;

    const touched = new WeakSet<ValidatableControl>();

    const syncControl = (control: ValidatableControl) => {
      if (control.disabled || control.type === 'hidden' || control.type === 'submit') {
        control.removeAttribute('aria-invalid');
        return;
      }
      if (isControlUserInvalid(control)) {
        control.setAttribute('aria-invalid', 'true');
      } else {
        control.removeAttribute('aria-invalid');
      }
    };

    const handleBlur = (e: FocusEvent) => {
      if (!isValidatableControl(e.target)) return;
      touched.add(e.target);
      syncControl(e.target);
    };

    const handleInvalid = (e: Event) => {
      if (!isValidatableControl(e.target)) return;
      touched.add(e.target);
      e.target.setAttribute('aria-invalid', 'true');
    };

    const handleInput = (e: Event) => {
      if (!isValidatableControl(e.target)) return;
      if (!touched.has(e.target) && !e.target.hasAttribute('aria-invalid')) return;
      syncControl(e.target);
    };

    const handleReset = () => {
      for (const el of Array.from(form.elements)) {
        if (isValidatableControl(el)) {
          touched.delete(el);
          el.removeAttribute('aria-invalid');
        }
      }
    };

    form.addEventListener('blur', handleBlur, true);
    form.addEventListener('invalid', handleInvalid, true);
    form.addEventListener('input', handleInput);
    form.addEventListener('reset', handleReset);

    return () => {
      form.removeEventListener('blur', handleBlur, true);
      form.removeEventListener('invalid', handleInvalid, true);
      form.removeEventListener('input', handleInput);
      form.removeEventListener('reset', handleReset);
    };
  }, [formRef]);
}
