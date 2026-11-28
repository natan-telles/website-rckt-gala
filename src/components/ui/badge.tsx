import * as React from 'react';
import { Slot } from 'radix-ui';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center justify-center gap-1 whitespace-nowrap font-label text-[8px] px-2.5 py-1 rounded-sm [corner-shape:bevel] [&>svg]:size-3 [&>svg]:pointer-events-none',
  {
    variants: {
      variant: {
        gold: 'bg-gold text-black',
        carpet: 'bg-carpet text-ivory',
        outline: 'border border-gold/50 text-gold',
        muted: 'bg-muted text-ivory-dim',
      },
    },
    defaultVariants: { variant: 'gold' },
  }
);

function Badge({ className, variant, asChild = false, ...props }: React.ComponentProps<'span'> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'span';
  return <Comp data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
