import { Children, cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

type ControlProps = { id?: string; 'aria-describedby'?: string };

/**
 * Form field: a <label for=…> tied to its control by a generated id, with an optional hint linked through
 * aria-describedby. The control's accessible name is exactly the label text, so screen readers and
 * Playwright getByLabel('Name', { exact: true }) find it. The first element child is the control;
 * a custom control component must forward `id` and `aria-describedby` to its input/select.
 */
export function Field({ label, hint, className, children }: { label: ReactNode; hint?: ReactNode; className?: string; children: ReactNode }) {
  const auto = useId();
  const hintId = `${auto}-hint`;
  let id = auto;
  let claimed = false;
  const kids = Children.map(children, (c) => {
    if (claimed || !isValidElement(c)) return c;
    claimed = true;
    const el = c as ReactElement<ControlProps>;
    id = el.props.id ?? auto;
    return cloneElement(el, { id, 'aria-describedby': hint ? hintId : el.props['aria-describedby'] });
  });
  return (
    <div className={cn('space-y-1 text-sm', className)}>
      <label htmlFor={id} className="block font-medium leading-none">{label}</label>
      {kids}
      {hint && <p id={hintId} className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export const selectClass = 'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
