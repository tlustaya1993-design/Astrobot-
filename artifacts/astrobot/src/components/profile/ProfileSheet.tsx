import React, { useEffect, useState, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  LogOut,
  LogIn,
  BrainCircuit,
  Sparkles,
  Trash2,
  Pencil,
  Loader2,
  Save,
  Users,
  GraduationCap,
  LifeBuoy,
  Smartphone,
} from "lucide-react";
import { useLocation } from "wouter";
import { useTutorial } from "@/context/TutorialContext";
import { type AvatarConfig, DEFAULT_AVATAR } from "@/components/ui/AstroAvatar";
import IllustratedAvatar, {
  AvatarPortraitImage,
  avatarPortraitKey,
} from "@/components/ui/IllustratedAvatar";
import AvatarEditor from "@/components/ui/AvatarEditor";
import { getAuthHeaders } from "@/lib/session";
import { useAuth } from "@/context/AuthContext";
import { useAvatarSync } from "@/context/AvatarSyncContext";
import AuthModal from "@/components/AuthModal";
import AddContactModal from "@/components/chat/AddContactModal";
import type { Contact } from "@/components/chat/PeoplePanel";
import { CityAutocomplete } from "@/components/ui/CityAutocomplete";
import PaywallSheet from "@/components/billing/PaywallSheet";
import { SELLER } from "@/content/legal";
import { isStandalone } from "@/lib/pwa-detect";
import { requestPwaHelp } from "@/lib/pwa-hints";

interface UserProfile {
  name?: string | null;
  birthDate?: string | null;
  birthPlace?: string | null;
  birthTime?: string | null;
  birthLat?: number | null;
  birthLng?: number | null;
  birthTimeUnknown?: boolean | null;
  gender?: string | null;
  requestsUsed?: number | null;
  requestsBalance?: number | null;
  freeRemaining?: number | null;
  freeLimit?: number | null;
  isUnlimited?: boolean;
  requestsTotalPurchased?: number | null;
}

interface Memory {
  id: number;
  content: string;
  updatedAt: string;
}

function getZodiacSimple(m: number, d: number): string {
  if ((m === 3 && d >= 21) || (m === 4 && d <= 19)) return "Овен ♈";
  if ((m === 4 && d >= 20) || (m === 5 && d <= 20)) return "Телец ♉";
  if ((m === 5 && d >= 21) || (m === 6 && d <= 20)) return "Близнецы ♊";
  if ((m === 6 && d >= 21) || (m === 7 && d <= 22)) return "Рак ♋";
  if ((m === 7 && d >= 23) || (m === 8 && d <= 22)) return "Лев ♌";
  if ((m === 8 && d >= 23) || (m === 9 && d <= 22)) return "Дева ♍";
  if ((m === 9 && d >= 23) || (m === 10 && d <= 22)) return "Весы ♎";
  if ((m === 10 && d >= 23) || (m === 11 && d <= 21)) return "Скорпион ♏";
  if ((m === 11 && d >= 22) || (m === 12 && d <= 21)) return "Стрелец ♐";
  if ((m === 12 && d >= 22) || (m === 1 && d <= 19)) return "Козерог ♑";
  if ((m === 1 && d >= 20) || (m === 2 && d <= 18)) return "Водолей ♒";
  return "Рыбы ♓";
}

function formatBirthDate(s: string): string {
  try {
    const d = new Date(s);
    return d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
  } catch {
    return s;
  }
}

function toInputDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

/** «HH:mm» для input type=time из произвольной строки времени */
function toInputTime(raw?: string | null): string {
  if (!raw) return "";
  const m = String(raw).match(/(\d{1,2}):(\d{2})/);
  if (!m) return "";
  const h = m[1].padStart(2, "0");
  const min = m[2];
  return `${h}:${min}`;
}

type Section = "view" | "avatar" | "memories" | "edit";

/** Полный объект для API (все поля, иначе нормализация на сервере может «съесть» образ) */
function toAvatarApiPayload(cfg: AvatarConfig): AvatarConfig {
  return {
    archetype: cfg.archetype ?? DEFAULT_AVATAR.archetype,
    hairStyle: cfg.hairStyle || DEFAULT_AVATAR.hairStyle,
    hairColor: cfg.hairColor || DEFAULT_AVATAR.hairColor,
    robeColor: cfg.robeColor || DEFAULT_AVATAR.robeColor,
    eyeColor: cfg.eyeColor || DEFAULT_AVATAR.eyeColor,
  };
}

interface Props {
  open: boolean;
  onClose: () => void;
  onChartMetaChanged?: () => void;
  /** Полноэкранная страница вместо нижнего шита */
  variant?: "sheet" | "page";
  conversationId?: number;
}

export default function ProfileSheet({
  open,
  onClose,
  onChartMetaChanged,
  variant = "sheet",
  conversationId,
}: Props) {
  const { isLoggedIn, email, logout } = useAuth();
  const [, setLocation] = useLocation();
  const { start: startTutorial } = useTutorial();
  const { avatarConfig, setAvatarConfigLocal } = useAvatarSync();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [section, setSection] = useState<Section>("view");
  const [localAvatar, setLocalAvatar] = useState<AvatarConfig>(avatarConfig);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [memoriesLoading, setMemoriesLoading] = useState(false);
  const [avatarSaving, setAvatarSaving] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [showAddContact, setShowAddContact] = useState(false);
  const [contactToEdit, setContactToEdit] = useState<Contact | null>(null);
  const [showPaywall, setShowPaywall] = useState(false);

  const [editName, setEditName] = useState("");
  const [editBirthDate, setEditBirthDate] = useState("");
  const [editBirthTime, setEditBirthTime] = useState("");
  const [editBirthTimeUnknown, setEditBirthTimeUnknown] = useState(false);
  const [editBirthPlace, setEditBirthPlace] = useState("");
  const [editBirthLat, setEditBirthLat] = useState("");
  const [editBirthLng, setEditBirthLng] = useState("");

  useEffect(() => {
    if (section !== "avatar") {
      setLocalAvatar(avatarConfig);
    }
  }, [avatarConfig, section]);

  useEffect(() => {
    if (section === "avatar") {
      setLocalAvatar(avatarConfig);
    }
  }, [section]);

  const applyUserPayload = useCallback(
    (raw: Record<string, unknown>) => {
      const { chartMetaChanged: _c, ...rest } = raw;
      setProfile(rest as UserProfile);
      const ac = raw.avatarConfig;
      if (ac != null && typeof ac === "object") {
        setAvatarConfigLocal({ ...DEFAULT_AVATAR, ...(ac as AvatarConfig) });
      }
    },
    [setAvatarConfigLocal],
  );

  const fetchProfile = useCallback(async () => {
    try {
      const res = await fetch("/api/users/me", { headers: getAuthHeaders() });
      if (res.ok) applyUserPayload((await res.json()) as Record<string, unknown>);
    } catch {
      /* ignore */
    }
  }, [applyUserPayload]);

  const fetchMemories = useCallback(async () => {
    setMemoriesLoading(true);
    try {
      const res = await fetch("/api/openai/memories", { headers: getAuthHeaders() });
      if (res.ok) setMemories(await res.json());
    } catch {
      /* ignore */
    } finally {
      setMemoriesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void fetchProfile();
      setSection("view");
    }
  }, [open, fetchProfile]);

  useEffect(() => {
    if (section === "memories") void fetchMemories();
  }, [section, fetchMemories]);

  const fetchProfileContacts = useCallback(async () => {
    if (!isLoggedIn) return;
    setContactsLoading(true);
    try {
      const res = await fetch("/api/contacts", { headers: getAuthHeaders() });
      if (res.ok) setContacts((await res.json()) as Contact[]);
    } catch {
      /* ignore */
    } finally {
      setContactsLoading(false);
    }
  }, [isLoggedIn]);

  useEffect(() => {
    if (open && isLoggedIn && section === "view") void fetchProfileContacts();
  }, [open, isLoggedIn, section, fetchProfileContacts]);

  useEffect(() => {
    if (section !== "edit" || !profile) return;
    setEditName(profile.name ?? "");
    setEditBirthDate(toInputDate(profile.birthDate));
    setEditBirthTime(toInputTime(profile.birthTime));
    setEditBirthTimeUnknown(Boolean(profile.birthTimeUnknown));
    setEditBirthPlace(profile.birthPlace ?? "");
    setEditBirthLat(
      profile.birthLat != null && Number.isFinite(profile.birthLat) ? String(profile.birthLat) : "",
    );
    setEditBirthLng(
      profile.birthLng != null && Number.isFinite(profile.birthLng) ? String(profile.birthLng) : "",
    );
    setProfileError(null);
  }, [section, profile]);

  const handleDeleteMemory = async (id: number) => {
    try {
      await fetch(`/api/openai/memories/${id}`, { method: "DELETE", headers: getAuthHeaders() });
      setMemories((m) => m.filter((x) => x.id !== id));
    } catch {
      /* ignore */
    }
  };

  const handleSaveAvatar = async () => {
    setProfileError(null);
    setAvatarSaving(true);
    const payload = toAvatarApiPayload(localAvatar);
    setAvatarConfigLocal(payload);
    try {
      const res = await fetch("/api/users/me", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ avatarConfig: payload }),
      });
      if (!res.ok) throw new Error("save_failed");
      const raw = (await res.json()) as Record<string, unknown>;
      applyUserPayload(raw);
      setSection("view");
    } catch {
      setProfileError("Не удалось сохранить аватар. Попробуйте ещё раз.");
    } finally {
      setAvatarSaving(false);
    }
  };

  const handleSaveProfile = async () => {
    setProfileSaving(true);
    setProfileError(null);
    const latStr = editBirthLat.trim();
    const lngStr = editBirthLng.trim();
    if (latStr !== "" && !Number.isFinite(Number(latStr))) {
      setProfileError("Некорректная широта (ожидается число).");
      setProfileSaving(false);
      return;
    }
    if (lngStr !== "" && !Number.isFinite(Number(lngStr))) {
      setProfileError("Некорректная долгота (ожидается число).");
      setProfileSaving(false);
      return;
    }
    const body: Record<string, unknown> = {
      name: editName.trim() || null,
      birthDate: editBirthDate || null,
      birthTime: editBirthTimeUnknown ? null : editBirthTime || null,
      birthTimeUnknown: editBirthTimeUnknown,
      birthPlace: editBirthPlace.trim() || null,
      birthLat: latStr === "" ? null : Number(latStr),
      birthLng: lngStr === "" ? null : Number(lngStr),
    };
    try {
      const res = await fetch("/api/users/me", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error("save_failed");
      const raw = (await res.json()) as Record<string, unknown> & { chartMetaChanged?: boolean };
      applyUserPayload(raw);
      if (raw.chartMetaChanged) onChartMetaChanged?.();
      setSection("view");
    } catch {
      setProfileError("Не удалось сохранить профиль. Проверьте данные и попробуйте снова.");
    } finally {
      setProfileSaving(false);
    }
  };

  const zodiac = profile?.birthDate
    ? getZodiacSimple(
        new Date(profile.birthDate).getMonth() + 1,
        new Date(profile.birthDate).getDate(),
      )
    : null;
  const remainingRequests =
    profile && !profile.isUnlimited
      ? Math.max(0, profile.freeRemaining ?? 0) + Math.max(0, profile.requestsBalance ?? 0)
      : null;

  const backLabel =
    section === "avatar" || section === "memories" || section === "edit" ? "← Назад" : null;

  const isPage = variant === "page";

  const cardClassName =
    isPage
      ? "relative w-full max-w-2xl mx-auto bg-background flex flex-col flex-1 min-h-0 overflow-hidden"
      : section === "avatar"
        ? "relative w-full max-w-2xl bg-card border-t border-border rounded-t-3xl shadow-2xl flex flex-col max-h-[min(92dvh,920px)] min-h-0 overflow-hidden"
        : "relative w-full max-w-2xl bg-card border-t border-border rounded-t-3xl shadow-2xl flex flex-col max-h-[min(92dvh,920px)] min-h-0 overflow-hidden";

  const profileCard = (
            <div className={cardClassName}>
              {!isPage && (
              <div
                className={
                  section === "avatar"
                    ? "relative z-30 flex justify-center pt-3 pb-1 shrink-0 bg-card"
                    : "flex justify-center pt-3 pb-1 shrink-0 bg-card"
                }
              >
                <div className="w-10 h-1 rounded-full bg-border" />
              </div>
              )}

              <div
                className={
                  section === "avatar"
                    ? "relative z-30 flex items-center gap-2 px-4 sm:px-5 py-2.5 shrink-0 border-b border-border/30 bg-card"
                    : "flex items-center gap-2 px-4 sm:px-5 py-2.5 shrink-0 border-b border-border/30 bg-card"
                }
              >
                <div className="min-w-0 flex-1">
                  {backLabel ? (
                    <button
                      type="button"
                      onClick={() => setSection("view")}
                      className="text-sm text-muted-foreground hover:text-foreground transition py-2 -my-1 touch-manipulation"
                    >
                      {backLabel}
                    </button>
                  ) : (
                    <span className="text-base font-semibold font-display">Мой профиль</span>
                  )}
                </div>
                {section === "avatar" && (
                  <button
                    type="button"
                    disabled={avatarSaving}
                    onClick={() => void handleSaveAvatar()}
                    className="shrink-0 text-sm font-semibold px-4 py-2 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-60 transition touch-manipulation min-h-[44px]"
                  >
                    {avatarSaving ? "…" : "Сохранить"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="p-2.5 rounded-full hover:bg-white/5 transition shrink-0 touch-manipulation min-h-[44px] min-w-[44px] inline-flex items-center justify-center"
                  aria-label="Закрыть"
                >
                  <X className="w-4 h-4 text-muted-foreground" />
                </button>
              </div>

              {section === "view" && (
                <div
                  className={
                    isPage
                      ? "px-5 py-4 space-y-5 flex-1 min-h-0 overflow-y-auto pb-[max(2rem,env(safe-area-inset-bottom))]"
                      : "px-5 pb-[calc(3rem+env(safe-area-inset-bottom,0px))] space-y-5 max-h-[80vh] overflow-y-auto"
                  }
                >
                  {!isLoggedIn && (
                    <div
                      className="rounded-2xl border border-primary/35 bg-primary/[0.04] p-4"
                      data-tutorial-id="profile-auth"
                    >
                      <div className="flex items-start gap-3">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-primary/30 bg-primary/[0.08]">
                          <Sparkles className="h-5 w-5 text-primary" />
                        </div>
                        <div className="min-w-0 flex-1 space-y-2">
                          <button
                            type="button"
                            onClick={() => setShowAuthModal(true)}
                            className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 touch-manipulation"
                          >
                            <LogIn className="h-4 w-4 shrink-0" />
                            Войти / Зарегистрироваться
                          </button>
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            Чтобы сохранять карты, контакты, историю диалогов и покупки на всех устройствах
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="space-y-3">
                  <div className="flex items-center gap-4">
                    <div className="relative shrink-0">
                      <div className="h-20 w-20 overflow-hidden rounded-full border-2 border-primary/40 shadow-[0_0_16px_rgba(212,175,55,0.2)]">
                        <IllustratedAvatar config={avatarConfig} size={80} relaxedCrop />
                      </div>
                      <button
                        type="button"
                        onClick={() => setSection("avatar")}
                        className="absolute -bottom-0.5 -right-0.5 flex h-8 w-8 items-center justify-center rounded-full border-2 border-background bg-card text-primary shadow-md transition hover:bg-primary/15 touch-manipulation"
                        aria-label="Редактировать аватар"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-display text-lg font-semibold">
                        {profile?.name || "Пользователь"}
                      </p>
                      {zodiac && <p className="text-sm font-medium text-primary">{zodiac}</p>}
                      {profile?.requestsUsed != null && (
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {profile.requestsUsed} {pluralRequests(profile.requestsUsed)} отправлено
                        </p>
                      )}
                      {profile?.isUnlimited && (
                        <p className="mt-0.5 text-xs text-emerald-400">Безлимитный доступ активен</p>
                      )}
                      {!profile?.isUnlimited && profile?.freeRemaining != null && (
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          Бесплатно: {profile.freeRemaining}{profile.freeLimit != null && `/${profile.freeLimit}`}
                        </p>
                      )}
                      {remainingRequests != null && (
                        <p className="mt-0.5 text-xs text-primary/80">
                          Осталось: {remainingRequests} {pluralRequests(remainingRequests)}
                        </p>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    data-tutorial-id="profile-buy"
                    onClick={() => setShowPaywall(true)}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-primary/30 bg-primary/15 py-2.5 text-sm font-medium text-primary transition-all hover:bg-primary/25"
                  >
                    Хочу больше разборов
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      const q =
                        conversationId != null ? `?conversationId=${conversationId}` : "";
                      setLocation(`/support${q}`);
                    }}
                    className="flex w-full items-center gap-3 rounded-xl border border-border/50 bg-white/[0.03] px-3.5 py-2.5 text-left transition-all hover:border-primary/35 hover:bg-white/[0.06]"
                  >
                    <LifeBuoy className="h-4 w-4 text-primary shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-foreground">Служба поддержки</span>
                      <span className="block text-[11px] text-muted-foreground">Проблема или вопрос по приложению</span>
                    </span>
                    <span className="text-xs text-muted-foreground shrink-0">→</span>
                  </button>
                  {!isStandalone() ? (
                    <button
                      type="button"
                      onClick={() => {
                        requestPwaHelp();
                        onClose();
                      }}
                      className="flex w-full items-center gap-3 rounded-xl border border-border/50 bg-white/[0.03] px-3.5 py-2.5 text-left transition-all hover:border-primary/35 hover:bg-white/[0.06]"
                    >
                      <Smartphone className="h-4 w-4 text-primary shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-foreground">Поставить меня на экран</span>
                        <span className="block text-[11px] text-muted-foreground">Расскажу, куда нажать</span>
                      </span>
                      <span className="text-xs text-muted-foreground shrink-0">→</span>
                    </button>
                  ) : null}
                  </div>

                  {isLoggedIn && (
                    <div className="rounded-2xl border border-border/50 bg-white/[0.02] p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-medium flex items-center gap-2 min-w-0">
                          <Users className="w-4 h-4 text-primary shrink-0" />
                          <span className="truncate">Карты близких</span>
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setContactToEdit(null);
                            setShowAddContact(true);
                          }}
                          className="text-xs font-semibold text-primary shrink-0 touch-manipulation py-1.5 px-2 rounded-lg hover:bg-primary/10"
                        >
                          + Добавить
                        </button>
                      </div>
                      <p className="text-[11px] text-muted-foreground leading-snug">
                        Для совместимости: сын, партнёр и др. — те же карты, что в чате в ряду рядом с «Я».
                      </p>
                      {contactsLoading ? (
                        <p className="text-xs text-muted-foreground py-2">Загрузка…</p>
                      ) : contacts.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          Пока никого не добавлено. Нажми «+ Добавить» и введи дату, время и город рождения.
                        </p>
                      ) : (
                        <ul className="space-y-1">
                          {contacts.map((c) => (
                            <li key={c.id}>
                              <button
                                type="button"
                                onClick={() => {
                                  setContactToEdit(c);
                                  setShowAddContact(false);
                                }}
                                className="w-full text-left py-2.5 px-3 rounded-xl border border-border/40 text-sm hover:bg-white/5 touch-manipulation"
                              >
                                <span className="font-medium">{c.name}</span>
                                {c.relation ? (
                                  <span className="text-muted-foreground"> · {c.relation}</span>
                                ) : null}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {profile?.birthDate && (
                    <InfoRow label="Дата рождения" value={formatBirthDate(profile.birthDate)} />
                  )}
                  {profile?.birthTime && (
                    <InfoRow label="Время рождения" value={profile.birthTime} />
                  )}
                  {profile?.birthPlace && (
                    <InfoRow label="Место рождения" value={profile.birthPlace} />
                  )}

                  <button
                    type="button"
                    onClick={() => setSection("edit")}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-border py-2.5 text-sm font-medium text-foreground transition hover:bg-white/5"
                  >
                    <Pencil className="h-4 w-4" />
                    Редактировать данные профиля
                  </button>

                  {!profile?.birthDate && !profile?.name && (
                    <p className="text-sm text-muted-foreground text-center py-3">
                      Пройди онбординг, чтобы добавить данные
                    </p>
                  )}

                  <button
                    type="button"
                    onClick={() => { startTutorial(); onClose(); }}
                    className="w-full flex items-center gap-3 py-2.5 px-4 rounded-2xl border border-border/40 hover:border-primary/30 hover:bg-white/5 transition text-muted-foreground"
                  >
                    <GraduationCap className="w-4 h-4 text-primary/70 shrink-0" />
                    <span className="text-sm">Пройти обучение снова</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSection("memories")}
                    className="w-full flex items-center gap-3 py-3 px-4 rounded-2xl border border-border/40 hover:border-primary/30 hover:bg-white/5 transition"
                  >
                    <BrainCircuit className="w-4 h-4 text-primary shrink-0" />
                    <div className="flex-1 text-left">
                      <p className="text-sm font-medium">Моя память</p>
                      <p className="text-xs text-muted-foreground">Что AstroBot помнит о тебе</p>
                    </div>
                    <span className="text-xs text-muted-foreground">→</span>
                  </button>

                  {isLoggedIn && (
                    <div className="space-y-2 border-t border-border/40 pt-3">
                      {email && <p className="truncate text-xs text-muted-foreground">{email}</p>}
                      <button
                        type="button"
                        onClick={() => {
                          logout();
                          onClose();
                        }}
                        className="flex w-full items-center justify-center gap-2 rounded-xl border border-destructive/30 py-2 text-sm font-medium text-destructive transition hover:bg-destructive/10"
                      >
                        <LogOut className="h-4 w-4" />
                        Выйти из аккаунта
                      </button>
                    </div>
                  )}

                  <div className="space-y-1.5 px-1 pt-2 text-[11px] leading-snug text-muted-foreground">
                    <p>{SELLER.shortName}</p>
                    <p>ИНН {SELLER.inn} · ОГРНИП {SELLER.ogrnip}</p>
                    <p>{SELLER.email}</p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                      <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => { onClose(); setLocation('/offer'); }}>
                        Оферта
                      </button>
                      <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => { onClose(); setLocation('/privacy'); }}>
                        Политика
                      </button>
                      <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => { onClose(); setLocation('/consent'); }}>
                        Согласие
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <AuthModal open={showAuthModal} onClose={() => setShowAuthModal(false)} initialTab="login" />
              <PaywallSheet open={showPaywall} onClose={() => setShowPaywall(false)} />

              {section === "memories" && (
                <div
                  className={
                    isPage
                      ? "px-5 py-4 space-y-4 flex-1 min-h-0 overflow-y-auto pb-[max(2rem,env(safe-area-inset-bottom))]"
                      : "px-5 pb-8 space-y-4 max-h-[min(78dvh,640px)] min-h-0 overflow-y-auto"
                  }
                >
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Сюда попадают короткие факты из диалога (имя, город, важные события, переживания), которые
                    ты сам упоминаешь в сообщениях — не каждый ответ астролога. Можно удалить любую запись.
                  </p>

                  {memoriesLoading && (
                    <div className="flex justify-center py-8">
                      <div className="w-6 h-6 rounded-full border-2 border-primary border-t-transparent animate-spin" />
                    </div>
                  )}

                  {!memoriesLoading && memories.length === 0 && (
                    <div className="text-center py-10 space-y-2">
                      <BrainCircuit className="w-10 h-10 text-muted-foreground/30 mx-auto" />
                      <p className="text-sm text-muted-foreground">Пока ничего не запомнено</p>
                      <p className="text-xs text-muted-foreground/60">
                        Память заполнится после нескольких разговоров
                      </p>
                    </div>
                  )}

                  {!memoriesLoading &&
                    memories.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-start gap-3 py-3 px-4 rounded-2xl border border-border/40 bg-white/[0.02] group"
                      >
                        <p className="flex-1 text-sm text-foreground leading-relaxed">{m.content}</p>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMemory(m.id)}
                          className="shrink-0 p-1.5 rounded-lg opacity-100 sm:opacity-0 sm:group-hover:opacity-100 hover:bg-destructive/10 text-destructive transition-all"
                          title="Удалить"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                </div>
              )}

              {section === "edit" && (
                <div
                  className={
                    isPage
                      ? "px-5 py-4 space-y-4 flex-1 min-h-0 overflow-y-auto pb-[max(2rem,env(safe-area-inset-bottom))]"
                      : "px-5 pb-8 space-y-4 max-h-[min(78dvh,640px)] min-h-0 overflow-y-auto"
                  }
                >
                  {profileError && (
                    <p className="text-sm text-destructive" role="alert">
                      {profileError}
                    </p>
                  )}
                  <label className="block space-y-1.5">
                    <span className="text-xs text-muted-foreground">Имя</span>
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full rounded-xl bg-background border border-border px-3 py-2.5 text-sm outline-none focus:border-primary/50"
                      placeholder="Как к тебе обращаться"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs text-muted-foreground">Дата рождения</span>
                    <input
                      type="date"
                      value={editBirthDate}
                      onChange={(e) => setEditBirthDate(e.target.value)}
                      className="w-full rounded-xl bg-background border border-border px-3 py-2.5 text-sm outline-none focus:border-primary/50"
                    />
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editBirthTimeUnknown}
                      onChange={(e) => setEditBirthTimeUnknown(e.target.checked)}
                      className="rounded border-border"
                    />
                    <span className="text-sm text-foreground">Время рождения неизвестно</span>
                  </label>
                  {!editBirthTimeUnknown && (
                    <label className="block space-y-1.5">
                      <span className="text-xs text-muted-foreground">Время рождения</span>
                      <input
                        type="time"
                        value={editBirthTime}
                        onChange={(e) => setEditBirthTime(e.target.value)}
                        className="w-full rounded-xl bg-background border border-border px-3 py-2.5 text-sm outline-none focus:border-primary/50"
                      />
                    </label>
                  )}
                  <label className="block space-y-1.5">
                    <span className="text-xs text-muted-foreground">Место рождения</span>
                    <CityAutocomplete
                      value={editBirthPlace}
                      onChange={(v, lat, lng) => {
                        setEditBirthPlace(v);
                        if (lat != null && lng != null) {
                          setEditBirthLat(String(lat));
                          setEditBirthLng(String(lng));
                        } else if (!v.trim()) {
                          setEditBirthLat("");
                          setEditBirthLng("");
                        }
                      }}
                      placeholder="Город, страна"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block space-y-1.5">
                      <span className="text-xs text-muted-foreground">Широта</span>
                      <input
                        value={editBirthLat}
                        onChange={(e) => setEditBirthLat(e.target.value)}
                        className="w-full rounded-xl bg-background border border-border px-3 py-2.5 text-sm outline-none focus:border-primary/50"
                        placeholder="напр. 55.75"
                        inputMode="decimal"
                      />
                    </label>
                    <label className="block space-y-1.5">
                      <span className="text-xs text-muted-foreground">Долгота</span>
                      <input
                        value={editBirthLng}
                        onChange={(e) => setEditBirthLng(e.target.value)}
                        className="w-full rounded-xl bg-background border border-border px-3 py-2.5 text-sm outline-none focus:border-primary/50"
                        placeholder="напр. 37.62"
                        inputMode="decimal"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    disabled={profileSaving}
                    onClick={() => void handleSaveProfile()}
                    className="w-full py-3 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 disabled:opacity-50 transition"
                  >
                    {profileSaving ? "Сохранение…" : "Сохранить"}
                  </button>
                </div>
              )}

              {section === "avatar" && (
                <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
                  <div className="min-h-0 flex-1 overflow-y-auto overflow-x-visible px-4 sm:px-5 pt-3 pb-4 space-y-5">
                    <div className="flex justify-center">
                      <div className="relative mx-auto rounded-full border-[4px] border-primary/75 shadow-[0_0_44px_rgba(212,175,55,0.36)] bg-[#08081a] w-[200px] h-[200px] sm:w-[220px] sm:h-[220px] md:w-[260px] md:h-[260px] overflow-hidden shrink-0">
                        <AvatarPortraitImage
                          key={avatarPortraitKey(localAvatar)}
                          config={localAvatar}
                          className="w-full h-full object-cover"
                          loading="eager"
                          cropOverride={{ objectPosition: "50% 42%", scale: 1 }}
                        />
                        <div className="absolute inset-0 rounded-full ring-1 ring-white/10 pointer-events-none" />
                      </div>
                    </div>
                    {profileError && (
                      <p className="text-sm text-destructive" role="alert">
                        {profileError}
                      </p>
                    )}
                    <AvatarEditor
                      value={localAvatar}
                      onChange={setLocalAvatar}
                      onSave={() => void handleSaveAvatar()}
                      saving={avatarSaving}
                      saveLabel="Сохранить образ"
                      hideSaveButton
                    />
                  </div>
                  <div className="shrink-0 px-4 sm:px-5 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-border/60 bg-card/98 backdrop-blur-md z-10">
                    <button
                      type="button"
                      disabled={avatarSaving}
                      onClick={() => void handleSaveAvatar()}
                      className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-primary to-accent text-primary-foreground font-semibold text-sm shadow-md inline-flex items-center justify-center gap-2 disabled:opacity-60 touch-manipulation min-h-[48px]"
                    >
                      {avatarSaving ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Save className="w-4 h-4" />
                      )}
                      Сохранить образ
                    </button>
                  </div>
                </div>
              )}
            </div>
  );

  const contactModal = (
    <AddContactModal
      open={showAddContact || contactToEdit != null}
      mode={contactToEdit ? "edit" : "create"}
      initialContact={contactToEdit}
      onClose={() => {
        setShowAddContact(false);
        setContactToEdit(null);
      }}
      onAdded={() => {
        void fetchProfileContacts();
        setShowAddContact(false);
        setContactToEdit(null);
      }}
      onDeleted={() => {
        void fetchProfileContacts();
        setContactToEdit(null);
      }}
    />
  );

  if (isPage) {
    if (!open) return null;
    return (
      <>
        {profileCard}
        {contactModal}
      </>
    );
  }

  return (
    <>
      <AnimatePresence>
        {open && (
          <>
            <motion.div
              className="fixed inset-0 z-[64] bg-black/60 backdrop-blur-sm"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={onClose}
            />

            <motion.div
              className="fixed bottom-0 inset-x-0 z-[65] flex justify-center"
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", damping: 28, stiffness: 300 }}
            >
              {profileCard}
            </motion.div>
          </>
        )}
      </AnimatePresence>
      {contactModal}
    </>
  );
}

function pluralRequests(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 14) return "запросов";
  if (mod10 === 1) return "запрос";
  if (mod10 >= 2 && mod10 <= 4) return "запроса";
  return "запросов";
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between items-start gap-3 py-2.5 border-b border-border/40">
      <span className="text-sm text-muted-foreground shrink-0">{label}</span>
      <span className="text-sm text-foreground text-right">{value}</span>
    </div>
  );
}
