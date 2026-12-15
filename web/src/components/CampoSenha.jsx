import { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useModoLive } from '../modoLive.js';
import { useT } from '../i18n/index.jsx';

const TEMPO_VISIVEL_MS = 15000;

/**
 * Senha de uma pessoa, com o olho no canto direito. Diferente do CampoSecreto (chaves e tokens), deixa o gerenciador de
 * senhas do navegador preencher e salvar. Depois de 15 s sem digitar, volta a cobrir sozinho.
 * No Modo Live o olho trava, como nos outros segredos. Na tela de entrada não ("semTrava"): ali não há como desligar o modo.
 */
export default function CampoSenha({ value, semTrava = false, ...props }) {
  const t = useT();
  const [visivel, setVisivel] = useState(false);
  const { ativo: live } = useModoLive();
  const travado = live && !semTrava;
  useEffect(() => {
    if (!visivel) return undefined;
    const relogio = setTimeout(() => setVisivel(false), TEMPO_VISIVEL_MS);
    return () => clearTimeout(relogio);
  }, [visivel, value]);
  const aberto = visivel && !travado;
  const rotulo = travado ? t('live.segredoTravado') : t(aberto ? 'senha.esconder' : 'senha.mostrar');
  return (
    <span className="segredo-campo campo-senha">
      <input {...props} value={value} type={aberto ? 'text' : 'password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      {/* preventDefault: clicar no olho não tira o cursor de dentro do campo */}
      <button type="button" className="segredo-olho" onMouseDown={(e) => e.preventDefault()} onClick={() => setVisivel(!aberto)}
        disabled={travado} title={rotulo} aria-label={rotulo} aria-pressed={aberto}>
        {aberto ? <EyeOff size={17} /> : <Eye size={17} />}
      </button>
    </span>
  );
}

/** Código de 6 dígitos (e-mail ou aplicativo). O celular sugere o código sozinho quando consegue (one-time-code). */
export function CampoCodigo({ value, onChange, ...props }) {
  return (
    <input {...props} className="campo-codigo" type="text" inputMode="numeric" autoComplete="one-time-code" placeholder="000000"
      value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))} required minLength={6} />
  );
}
