// Sem importar nada: usado pelo banco (função SQL sem_acento) e pelas buscas.

/** Texto para comparar em buscas: sem acento e em minúsculas ("JOSUÉ" e "josue" ficam iguais) */
export const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
