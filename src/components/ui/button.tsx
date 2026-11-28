import * as React from 'react';
import { Slot } from 'radix-ui';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

// Botão shadcn com as variantes da Gala. As classes .btn-* (globals.css) carregam
// o visual: chanfro, moldura dupla dourada, brilho no hover e seta que anda.
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-3 whitespace-nowrap font-medium cursor-pointer outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-55 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        carpet: 'btn-carpet',
        gold: 'btn-gold',
        outline: 'btn-gold-outline',
        ghost: 'text-ivory-dim hover:text-ivory hover:bg-accent rounded-md transition-colors',
        link: 'text-gold underline-offset-4 hover:underline',
      },
      size: {
        sm: 'px-5 py-2.5 text-[9px] tracking-[0.2em] uppercase',
        default: 'px-7 py-3.5 text-[10px] tracking-[0.25em] uppercase',
        lg: 'px-10 py-4 text-[11px] tracking-[0.25em] uppercase',
        icon: 'size-9 rounded-md',
      },
    },
    defaultVariants: { variant: 'carpet', size: 'default' },
  }
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'button';
  return <Comp data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}

export { Button, buttonVariants };
