import * as React from 'react';

import { cn } from '@/lib/utils';

// Campo da Gala: .input-gala traz chanfro leve e halo dourado no foco
function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return <input type={type} data-slot="input" className={cn('input-gala disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-carpet', className)} {...props} />;
}

export { Input };
