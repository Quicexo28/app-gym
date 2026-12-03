import { Capacitor } from "@capacitor/core";
import { Share } from "@capacitor/share";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";

import {
  adjustCoachSeats,
  getCoachBilling,
  getCoachInvite,
  openCoachBillingPortal,
  rotateCoachInvite,
  setCoachInviteEnabled,
  subscribeCoachPlan,
  type CoachBilling,
  type CoachInvite as CoachInviteData,
} from "../api";
import QrCode from "../components/QrCode";
import { useViewScopes } from "../state/viewScopes";
import { errorMessage } from "../lib/errors";

// Nativo: la suscripcion no se gestiona desde la app (Apple 3.1.1 / Google Play Payments).
const isNativeApp = Capacitor.isNativePlatform();
// El webview de Android no tiene `navigator.share`: en nativo se usa el plugin.
const canShare = isNativeApp || typeof navigator.share === "function";

export default function CoachInvite() {
  const { coachView } = useViewScopes();
  const [searchParams, setSearchParams] = useSearchParams();

  const [invite, setInvite] = useState<CoachInviteData | null>(null);
  const [billing, setBilling] = useState<CoachBilling | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState(() => {
    const checkout = searchParams.get("checkout");
    if (!checkout || isNativeApp) return "";
    return checkout === "success" ? "Pago confirmado." : "Pago cancelado.";
  });

  const refresh = useCallback(async () => {
    try {
      const [inviteRes, billingRes] = await Promise.all([getCoachInvite(), getCoachBilling()]);
      setInvite(inviteRes);
      setBilling(billingRes);
    } catch (cause: unknown) {
      setError(errorMessage(cause));
    }
  }, []);

  // Al volver a la vista de coach se muestra la carga otra vez.
  const [prevCoachView, setPrevCoachView] = useState(coachView);
  if (prevCoachView !== coachView) {
    setPrevCoachView(coachView);
    if (coachView) setLoading(true);
  }

  useEffect(() => {
    if (!coachView) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- falso positivo: refresh() solo hace setState después del await.
    refresh().finally(() => setLoading(false));
  }, [coachView, refresh]);

  useEffect(() => {
    const checkout = searchParams.get("checkout");
    if (!checkout) return;
    if (isNativeApp) {
      const cleaned = new URLSearchParams(searchParams);
      cleaned.delete("checkout");
      setSearchParams(cleaned, { replace: true });
      return;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- falso positivo: refresh() solo hace setState después del await.
    void refresh();
    const next = new URLSearchParams(searchParams);
    next.delete("checkout");
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Nativo: el origin es https://localhost o capacitor://localhost; un link asi no sirve fuera de la app.
  function inviteText(code: string): string {
    return isNativeApp ? code : `${window.location.origin}/coach/invite?code=${encodeURIComponent(code)}`;
  }

  async function shareInvite() {
    if (!invite) return;
    try {
      const data = { title: "Invitación a Alzo", text: inviteText(invite.invite_code) };
      if (isNativeApp) await Share.share(data);
      else await navigator.share(data);
    } catch {
      // Cerrar el menu de compartir llega como error: no hay nada que avisar.
    }
  }

  async function copyInviteLink() {
    if (!invite) return;
    const link = inviteText(invite.invite_code);
    try {
      await navigator.clipboard.writeText(link);
      setInfo(isNativeApp ? "Código copiado." : "Link copiado.");
    } catch {
      setInfo(`Código: ${invite.invite_code}`);
    }
  }

  async function rotateCode() {
    setBusy(true);
    setError("");
    setInfo("");
    try {
      const res = await rotateCoachInvite();
      setInvite(res);
      setInfo("Código regenerado.");
    } catch (cause: unknown) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled() {
    if (!invite) return;
    setBusy(true);
    setError("");
    try {
      const res = await setCoachInviteEnabled(!invite.invite_enabled);
      setInvite(res);
    } catch (cause: unknown) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function activatePlan() {
    setBusy(true);
    setError("");
    try {
      const res = await subscribeCoachPlan();
      window.location.href = res.checkout_url;
    } catch (cause: unknown) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }

  async function buySeat() {
    setBusy(true);
    setError("");
    setInfo("");
    try {
      const res = await adjustCoachSeats(1);
      setBilling(res);
      setInfo("Asiento extra agregado. Se cobra en tu próximo ciclo.");
    } catch (cause: unknown) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function openPortal() {
    setBusy(true);
    setError("");
    try {
      const res = await openCoachBillingPortal();
      window.location.href = res.portal_url;
    } catch (cause: unknown) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }

  if (!coachView) {
    return (
      <div className="container stack">
        <header className="titleBlock">
          <h1>Invitaciones y cupo</h1>
          <p>Esta vista está disponible con la vista coach encendida (interruptor arriba en la barra superior).</p>
        </header>
      </div>
    );
  }

  return (
    <div className="container stack">
      <header className="titleBlock">
        <h1>Invitaciones y cupo</h1>
        <p>Comparte tu código para que tus atletas se unan, y gestiona tu plan coach.</p>
      </header>

      {error ? <section className="message error">{error}</section> : null}
      {info ? <section className="message">{info}</section> : null}

      {loading || !invite ? (
        <section className="surface">
          <div className="emptyState">Cargando...</div>
        </section>
      ) : (
        <>
          <section className="surface stack compactStack">
            <div className="sectionHead">
              <h3>Tu código de invitación</h3>
              <p>Privado: solo entra quien reciba este código o link directamente de ti.</p>
            </div>
            <div className="chipRow">
              <span className="chip">{invite.invite_code}</span>
              <span className="chip">{invite.invite_enabled ? "Invitaciones abiertas" : "Invitaciones pausadas"}</span>
              <span className="chip">
                {`Cupo: ${invite.capacity.used} / ${invite.capacity.total} (${invite.capacity.included} incluidos + ${invite.capacity.extra} extra)`}
              </span>
            </div>
            {invite.invite_enabled ? (
              <div className="stack compactStack">
                <QrCode value={invite.invite_code} label={`Código QR de la invitación ${invite.invite_code}`} />
                <span className="small">Tu atleta lo escanea desde la app del teléfono: Perfil → Coach → Escanear QR.</span>
              </div>
            ) : null}
            <div className="quickActions">
              {canShare ? (
                <button className="btn primary" onClick={() => void shareInvite()} disabled={busy || !invite.invite_enabled}>
                  Compartir…
                </button>
              ) : null}
              <button className="btn" onClick={() => void copyInviteLink()} disabled={busy}>
                {isNativeApp ? "Copiar código" : "Copiar link"}
              </button>
              <button className="btn" onClick={() => void rotateCode()} disabled={busy}>
                Regenerar código
              </button>
              <button className="btn" onClick={() => void toggleEnabled()} disabled={busy}>
                {invite.invite_enabled ? "Pausar invitaciones" : "Reanudar invitaciones"}
              </button>
            </div>
          </section>

          <section className="surface stack compactStack">
            <div className="sectionHead">
              <h3>Plan coach</h3>
              <p>Estado: {billing?.status === "active" ? "activo" : billing?.status === "past_due" ? "pago pendiente" : "sin activar"}</p>
            </div>
            {isNativeApp ? (
              <p className="small">La suscripción no se gestiona desde la app.</p>
            ) : !billing?.has_subscription ? (
              <div className="quickActions">
                <button className="btn primary" onClick={() => void activatePlan()} disabled={busy}>
                  Activar plan coach
                </button>
              </div>
            ) : (
              <div className="quickActions">
                <button className="btn primary" onClick={() => void buySeat()} disabled={busy}>
                  Comprar asiento extra
                </button>
                <button className="btn" onClick={() => void openPortal()} disabled={busy}>
                  Gestionar pago
                </button>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
