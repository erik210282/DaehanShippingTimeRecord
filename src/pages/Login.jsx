import {uiTitle} from '../components/actionTheme.mjs';
import {registerQuickWords} from '../production/quickWords.mjs';
import React, { useEffect, useState } from 'react';
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ToastContainer, toast } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { supabase } from "../supabase/client";
import logo from "../assets/Daehan.png";
import LanguageBar from "../components/LanguageBar";
import { DSInput, BtnPrimary } from "../components/controls";

export default function Login() {
  const { t, i18n } = useTranslation();
  registerQuickWords(i18n);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('lang');
      const lang = saved || i18n.language || 'es';
      if (lang && i18n.language !== lang) {
        i18n.changeLanguage(lang);
      }
    } catch {
    }
  }, [i18n]);

  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword,setShowPassword]=useState(false);
  const [busy, setBusy] = useState(false);

  const handleLogin = async (e) => {
    e.preventDefault();
    if (!email || !password) {
      toast.error(t("missingFields") || "Faltan campos");
      return;
    }

    try {
      setBusy(true);
      const normalizedEmail = email.trim().toLowerCase();

      const { data, error } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });
      if (error || !data?.user) {
        toast.error(t("invalidCredentials") || "Correo o contraseña inválidos");
        return;
      }

      try { sessionStorage.removeItem(`announcements-seen:${data.user.id}`); sessionStorage.removeItem('announcement-return'); } catch {}

      // El perfil activo es obligatorio para entrar a la aplicación.
      const { data: profile, error: pErr } = await supabase
        .from("operadores")
        .select("role, activo, nombre")
        .eq("uid", data.user.id)   // uid en operadores = id en auth.users
        .maybeSingle();

      if (pErr) {
        toast.error(t("error") || "Ocurrió un error");
        await supabase.auth.signOut();
        return;
      }

      if (!profile || profile.activo !== true) {
        toast.error(t("notActive") || "Tu usuario no está activo");
        await supabase.auth.signOut();
        return;
      }
      const allowedRoles = ["operador", "supervisor"];
      if (!allowedRoles.includes(profile.role)) {
        toast.error(t("wrongRole") || "No tienes permisos para entrar");
        await supabase.auth.signOut();
        return;
      }

      localStorage.setItem("usuario", JSON.stringify(data.user));
      toast.success(t("welcome_user", { name: profile?.nombre ?? "" }) || "¡Bienvenido!");
      navigate("/inicio");
    } catch (err) {
      toast.error(t("error") || "Ocurrió un error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-screen">
      <LanguageBar fixedTopRight />

      <img className="login-logo" src={logo} alt="DAEHAN" />

      <div className="login-card">
        <h2 className="login-title">{uiTitle(t("title")) || "Sign In"}</h2>
        <form onSubmit={handleLogin} autoComplete="on">
          <label className="login-label">{t("email") || "Email"}</label>
          <DSInput
            type="email"
            name="email"
            autoComplete="email"
            placeholder={t("email_placeholder") || "Email"}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />

          <label className="login-label">{t("password") || "Password"}</label>
          <div style={{position:'relative'}}>
          <DSInput
            type={showPassword?'text':'password'}
            style={{paddingRight:52}}
            name="password"
            autoComplete="current-password"
            placeholder={t("password_placeholder") || "Password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button type="button" aria-label={t(showPassword?'qp_hide_password':'qp_show_password')} aria-pressed={showPassword} onMouseDown={e=>e.preventDefault()} onClick={()=>setShowPassword(value=>!value)} style={{position:'absolute',right:2,top:0,height:44,width:44,display:'flex',alignItems:'center',justifyContent:'center',padding:0,border:0,borderRadius:8,background:'transparent',color:'#A0AEC0',cursor:'pointer'}}>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>{showPassword&&<path d="m3 3 18 18"/>}</svg>
          </button>
          </div>
          <BtnPrimary intent="confirm" type="submit" disabled={busy} style={{ width: "100%", marginTop: 12 }}>
            {busy ? (t("loading") || "Cargando...") : (t("signIn") || "Sign In")}
          </BtnPrimary>
        </form>
      </div>
      <ToastContainer position="top-center" autoClose={1200} />
    </div>
  );
}
