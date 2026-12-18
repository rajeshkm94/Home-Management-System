import * as React from 'react';
import { cn } from '@/lib/utils';

const make = (base: string, tag: 'div' | 'h3' | 'p' = 'div') => {
  const C = React.forwardRef<HTMLElement, React.HTMLAttributes<HTMLElement>>(({ className, ...props }, ref) =>
    React.createElement(tag, { ref, className: cn(base, className), ...props }));
  C.displayName = `Card-${base.split(' ')[0]}`;
  return C;
};
export const Card = make('rounded-lg border bg-card text-card-foreground shadow-sm');
export const CardHeader = make('flex flex-col space-y-1.5 p-4 md:p-6');
export const CardTitle = make('text-lg font-semibold leading-none tracking-tight', 'h3');
export const CardDescription = make('text-sm text-muted-foreground', 'p');
export const CardContent = make('p-4 pt-0 md:p-6 md:pt-0');
