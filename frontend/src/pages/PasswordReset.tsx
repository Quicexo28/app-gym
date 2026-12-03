import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { ApiError, confirmPasswordReset, requestPasswordReset } from "../api";
import { PASSWORD_MIN_LENGTH, readResetToken } from "../lib/passwordReset";

const INVALID_LINK = "El enlace no es válido, ya se usó o caducó. Pide uno nuevo.";

function toFriendlyError(error: unknown, withToken: boolean): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.";
    if (error.status === 503) return "La recuperación de contraseña no está disponible.";
    // Con token, la contraseña ya se validó aquí: un 400/422 solo puede ser el enlace.
    if (error.status === 400 || error.status === 422) return withToken ? INVALID_LINK : "Correo inválido.";
    return error.detail;
  }
  return "No se pudo completar la solicitud. Revisa tu conexión.";
}

/** Pide el enlace por correo o, si se abre desde el enlace (#token=...), fija la contraseña nueva. */
export default function PasswordReset() {
  const location = useLocation();
  const navigate = useNavigate();
  const [token] = useState(() => readResetToken(location.hash));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  // Quita el token de la barra de direcciones y del historial del navegador.
  useEffect(() => {
    if (location.hash) navigate(location.pathname, { replace: true });
  }, [location.hash, location.pathname, navigate]);

  const passwordsMatch = password === confirmPassword;
  const canSubmit = token
    ? password.length >= PASSWORD_MIN_LENGTH && passwordsMatch
    : email.trim().length > 0;

  async function submit() {
    setBusy(true);
    setError("");
    try {
      if (token) {
        await confirmPasswordReset(token, password);
      } else {
        await requestPasswordReset(email.trim());
      }
      setDone(true);
    } catch (e: unknown) {
      setError(toFriendlyError(e, !!token));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="loginWrap">
        <section className="surface loginCard">
          <div className="titleBlock">
            <h1>{token ? "Contraseña cambiada" : "Revisa tu correo"}</h1>
            <p>
              {token
                ? "Ya puedes iniciar sesión con tu contraseña nueva. Cerramos las sesiones abiertas en tus otros dispositivos."
                : "Si hay una cuenta con ese correo, te enviamos un enlace para cambiar la contraseña. Caduca en 30 minutos. Si no llega, revisa la carpeta de spam."}
            </p>
          </div>
          <Link to="/login" className="btn primary">
            Ir a iniciar sesión
          </Link>
        </section>
      </div>
    );
  }

  return (
    <div className="loginWrap">
      <section className="surface loginCard">
        <div className="titleBlock">
          <h1>{token ? "Elige una contraseña nueva" : "Recuperar contraseña"}</h1>
          <p>
            {token
              ? `Mínimo ${PASSWORD_MIN_LENGTH} caracteres. Al guardarla se cierran tus sesiones abiertas.`
              : "Escribe el correo de tu cuenta y te enviamos un enlace para cambiar la contraseña."}
          </p>
        </div>

        {error ? <div className="message error">{error}</div> : null}

        <form
          id="password-reset-form"
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && canSubmit) void submit();
          }}
        >
          {token ? (
            <>
              <div>
                <label className="smallLabel">Contraseña nueva</label>
                <input
                  className="input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  maxLength={128}
                />
              </div>
              <div>
                <label className="smallLabel">Confirmar contraseña</label>
                <input
                  className="input"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  maxLength={128}
                />
              </div>
              {confirmPassword && !passwordsMatch ? (
                <div className="smallLabel">Las contraseñas no coinciden.</div>
              ) : null}
            </>
          ) : (
            <div>
              <label className="smallLabel">Correo</label>
              <input
                className="input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
              />
            </div>
          )}
        </form>

        <div className="quickActions">
          <button type="submit" form="password-reset-form" className="btn primary" disabled={busy || !canSubmit}>
            {busy ? "Procesando..." : token ? "Guardar contraseña" : "Enviar enlace"}
          </button>
          <Link to="/login" className="btn">
            Volver a iniciar sesión
          </Link>
        </div>
      </section>
    </div>
  );
}
