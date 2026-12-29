'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { once, runAction } from '@/features/month/hooks/use-month';
import { SAVE_ERROR } from '@/features/month/save-error';
import type { ActionResult } from '@/features/month/server/action-result';
import { settingsKey } from '@/features/settings/domain/types';
import { wealthKey } from '@/features/wealth/domain/types';

/** Una compra puede tener cuotas en cualquier mes, y lo de Ajustes llega a varios. */
const touchedKeys = [['month'], wealthKey, settingsKey];

/**
 * Guarda sin cambio optimista. El error queda en `error`, para enseñarlo en la hoja; si ya se ha cerrado, sale en un aviso.
 * `context` se lee al empezar a guardar, por si cambia mientras tanto.
 */
export function useSheetMutation<V, C = undefined>(
  action: (vars: V) => Promise<ActionResult>,
  { context, onSaved }: { context?: () => C; onSaved?: (vars: V, context: C) => void } = {},
) {
  const qc = useQueryClient();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const mutation = useMutation({
    mutationFn: (vars: V) => runAction(() => action(vars)),
    onMutate: () => context?.() as C,
    onSuccess: (_result, vars, started) => onSaved?.(vars, started),
    onError: (error, vars) => {
      if (mounted.current) return;
      toast.error(error.message, error.message === SAVE_ERROR
        ? { action: { label: 'Reintentar', onClick: once(() => mutation.mutate(vars)) } }
        : undefined);
    },
    onSettled: (_result, error) => {
      const refreshed = Promise.all(touchedKeys.map((queryKey) => qc.invalidateQueries({ queryKey })));
      // Al guardar se espera, para volver a la lista ya cambiada; un error se enseña al momento.
      return error ? undefined : refreshed;
    },
  });

  return {
    /** `onDone` solo se llama si ha ido bien y la hoja sigue ahí. */
    save: async (vars: V, onDone: () => void) => {
      const saved = await mutation.mutateAsync(vars).then(() => true, () => false);
      if (saved && mounted.current) onDone();
    },
    error: mutation.error?.message ?? null,
    /** Con un guardado en marcha no hace nada: `reset` lo soltaría y su fallo no se vería. */
    clearError: () => { if (mutation.isError) mutation.reset(); },
    /** También después de guardar, mientras la hoja se cierra. */
    busy: mutation.isPending || mutation.isSuccess,
  };
}
