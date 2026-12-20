'use client';

import { speciesLabel, speciesPosterEmoji } from '@/lib/speciesCare';
import { useState, useRef, useCallback, useEffect, type ReactNode } from 'react';
import { MapPin, Siren } from 'lucide-react';
import { SheetHeader, SheetIcon, SheetShell, SHEET_Z } from '@/components/ui/sheet';
import type { PetHealthProfile } from '@/lib/petHealth';
import { getToken } from '@/lib/auth-token';
import { isNativeApp } from '@/lib/pwaPlatform';
import { reverseGeocode, formatReverseGeocodeResult } from '@/lib/osm';
import { classifyPhotoUpload, notAPetPhotoMessage, unusablePhotoMessage, type PhotoUploadOutcome } from '@/lib/photoModerationMessages';
import { ActivationAskSheet } from './ActivationAskSheet';
import { useOneTimeAsk } from '@/features/interactions/useOneTimeAsk';
import { requestLocationAndPersist } from '@/features/interactions/requestCorePermissions';
import { DateField } from '@/components/ui/DateField';

interface PetSumidoSheetProps {
  pet: PetHealthProfile;
  petPhotoUrl?: string | null;
  onClose: () => void;
  /** Chamado assim que o alerta é criado/atualizado no servidor — a Home
   *  atualiza o banner na hora, sem esperar o polling. */
  onAlertSaved?: () => void;
  onGoHome?: () => void;
  // Modo edição: alerta já existe, preenche os campos e chama PATCH
  editAlertId?: string;
  initialContact?: string;
  initialLocation?: string;
  initialCharacteristics?: string;
  initialMissingDate?: string;
  initialMissingTime?: string;
  // Aba "Perto de você" — conteúdo pronto (mesma lista/estado que já mora em
  // home/page.tsx, ver regionalMissingPetsBanner ali); esta sheet só decide
  // ONDE mostrar, nunca refaz a busca/estado dos alertas da região.
  nearbyContent?: ReactNode;
  nearbyCount?: number;
  // Vem de um deep link (ex.: toque num push de "pet sumido perto de você")
  // — sobrepõe a regra padrão de qual aba abre primeiro. Ver
  // homeModalRouting.ts / home/page.tsx.
  initialSection?: Section;
  // true = tutor.location_source === 'gps' (home/page.tsx já tem isso
  // carregado). Usado só pro aviso de ativação abaixo — nunca pro
  // preenchimento do campo "visto em" do formulário, que é outra fonte.
  userSharesLocation?: boolean;
}

type Step = 'form' | 'card';
type Section = 'nearby' | 'report';

function CameraIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M9 3 7.5 5H4a1.5 1.5 0 0 0-1.5 1.5v11A1.5 1.5 0 0 0 4 19h16a1.5 1.5 0 0 0 1.5-1.5v-11A1.5 1.5 0 0 0 20 5h-3.5L15 3H9Z" />
      <circle cx="12" cy="12" r="3.75" />
    </svg>
  );
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

// Espelha o backend (services/price-service/src/missing_pets/__init__.py,
// _effective_radius_km/_species_radius_cap_km): cresce com sqrt(horas) desde
// o desaparecimento — não linear — e trava num teto por espécie por volta de
// 72h. O backend recalcula o mesmo valor on-read a cada disparo/consulta.
const SPECIES_RADIUS_CAP_KM: Record<string, number> = { cat: 15, dog: 20 };
const DEFAULT_RADIUS_CAP_KM = 10;
const RADIUS_CAP_REACHED_AT_HOURS = 72;

function calcAutoRadius(missingDate: string, missingTime: string, species: string) {
  try {
    const [yr, mo, dy] = missingDate.split('-').map(Number);
    const [hh, mm] = (missingTime || '00:00').split(':').map(Number);
    const missingAt = new Date(yr, mo - 1, dy, hh, mm);
    const hoursElapsed = Math.max(0, (Date.now() - missingAt.getTime()) / 3600000);
    const capKm = SPECIES_RADIUS_CAP_KM[species] ?? DEFAULT_RADIUS_CAP_KM;
    const growthRate = capKm / Math.sqrt(RADIUS_CAP_REACHED_AT_HOURS);
    const grown = Math.ceil(growthRate * Math.sqrt(hoursElapsed));
    const rawKm = Math.min(capKm, Math.max(2, grown));
    return { km: rawKm, hoursElapsed: Math.round(hoursElapsed * 10) / 10, capKm };
  } catch {
    return { km: 2, hoursElapsed: 0, capKm: DEFAULT_RADIUS_CAP_KM };
  }
}

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function nowTime() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// Mesma normalização de profile/page.tsx (formatPhone/normalizeBRPhone) —
// duplicada aqui em vez de compartilhada porque as duas telas evoluem
// independente e o contrato é minúsculo (formatar DDD+número BR).
function normalizeBRPhoneDigits(raw: string): string {
  let d = raw.replace(/\D/g, '');
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
  return d;
}

export function formatBRPhoneInput(value: string): string {
  const numbers = normalizeBRPhoneDigits(value);
  if (numbers.length === 0) return '';
  if (numbers.length <= 2) return `(${numbers}`;
  if (numbers.length <= 6) return `(${numbers.slice(0, 2)}) ${numbers.slice(2)}`;
  if (numbers.length <= 10) return `(${numbers.slice(0, 2)}) ${numbers.slice(2, 6)}-${numbers.slice(6, 10)}`;
  return `(${numbers.slice(0, 2)}) ${numbers.slice(2, 7)}-${numbers.slice(7, 11)}`;
}

// Bug real (set/2026): o CTA "Gerar alerta" só checava contact.trim().length
// >= 8 — qualquer texto com 8+ caracteres (inclusive lixo, sem formato de
// telefone) liberava a geração e publicação de um alerta público com
// contato incontatável. DDD (2) + número (8 ou 9 dígitos) = 10 ou 11 dígitos
// é o único formato válido de celular/telefone BR.
export function isValidBRPhone(value: string): boolean {
  const digits = normalizeBRPhoneDigits(value);
  return digits.length === 10 || digits.length === 11;
}

export function PetSumidoSheet({
  pet, petPhotoUrl, onClose, onAlertSaved,
  editAlertId, initialContact = '', initialLocation = '',
  initialCharacteristics = '', initialMissingDate, initialMissingTime,
  nearbyContent, nearbyCount = 0, initialSection, userSharesLocation = false,
}: PetSumidoSheetProps) {
  const locationAsk = useOneTimeAsk('petmol_ps_location_ask_v1', !userSharesLocation);
  const isEditMode = Boolean(editAlertId);
  const [step, setStep] = useState<Step>('form');
  // O botão "Pet Sumido" agora só faz a função dele — reportar o próprio pet
  // — sem nenhum desvio pra lista de "perto de você" (isso já vive no pisco
  // ao lado do nome + visualizador em tela cheia). A aba "Perto de você"
  // sobrevive só pro deep link explícito de um push sobre o pet de outra
  // pessoa (initialSection), que continua sendo um fluxo totalmente
  // diferente de "reportar o meu".
  const [activeSection, setActiveSection] = useState<Section>(initialSection ?? 'report');
  const [contact, setContact] = useState(() => formatBRPhoneInput(initialContact));
  const [lastSeenLocation, setLastSeenLocation] = useState(initialLocation);
  const [characteristics, setCharacteristics] = useState(initialCharacteristics);
  const [missingDate, setMissingDate] = useState(initialMissingDate ?? todayISO());
  const [missingTime, setMissingTime] = useState(initialMissingTime ?? nowTime());
  const [photoPreview, setPhotoPreview] = useState<string | null>(petPhotoUrl || null);
  const [photoLoadFailed, setPhotoLoadFailed] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [shareSuccess, setShareSuccess] = useState(false);
  const [cardDataUrl, setCardDataUrl] = useState<string | null>(null);
  // Overlay "segure pra salvar" — no app nativo <a download> não funciona.
  const [savePosterOpen, setSavePosterOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Trava: um toque duplo / re-render não pode disparar o alerta 2x.
  const submitInFlightRef = useRef(false);
  const [alertSent, setAlertSent] = useState(false);
  // Página pública DESTE pet (vem do servidor ao criar/editar). É o link que vai no compartilhamento:
  // quem recebe vê o pet e o convite do app. Enquanto não chega, segue o link genérico.
  const [publicPath, setPublicPath] = useState<string | null>(null);
  const shareLink = publicPath ? `https://www.petmol.com.br${publicPath}` : 'petmol.com.br/achei-um-pet';
  const [alertBlocked, setAlertBlocked] = useState(false);
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [liveRadius, setLiveRadius] = useState(() => calcAutoRadius(initialMissingDate ?? todayISO(), initialMissingTime ?? nowTime(), pet.species || 'dog'));
  const [cep, setCep] = useState('');
  const [cepLoading, setCepLoading] = useState(false);
  const [cepError, setCepError] = useState('');
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState('');
  // Aviso sobre a MODERAÇÃO da foto (rejeitada/pendente) — o alerta em si
  // segue sendo criado mesmo assim (Pet Sumido é urgente, não pode travar
  // por causa da foto); isso só informa o tutor o que aconteceu com ela.
  const [photoModerationNotice, setPhotoModerationNotice] = useState<string | null>(null);
  // Foto recusada pela moderação: aviso vermelho NA tela do formulário (onde a foto foi escolhida).
  const [photoIssue, setPhotoIssue] = useState<string | null>(null);
  const [photoChecking, setPhotoChecking] = useState(false);
  // Resultado da moderação da foto escolhida (feita já ao escolher) — o alerta reaproveita, sem enviar de novo.
  const moderatedRef = useRef<{ preview: string; url: string | null; pendingNotice: string | null } | null>(null);
  const checkSeqRef = useRef(0);

  const handleCepChange = async (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 8);
    const formatted = digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;
    setCep(formatted);
    setCepError('');
    if (digits.length === 8) {
      setCepLoading(true);
      try {
        const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
        const data = await res.json();
        if (data.erro) {
          setCepError('CEP não encontrado');
        } else {
          const parts = [data.logradouro, data.bairro, `${data.localidade}/${data.uf}`].filter(Boolean);
          setLastSeenLocation(parts.join(', '));
        }
      } catch {
        setCepError('Erro ao consultar CEP');
      }
      setCepLoading(false);
    }
  };

  // Checagem ativa (não só onError na <img>): se a imagem já veio quebrada no
  // HTML de SSR, o navegador pode falhar o load antes do React hidratar e
  // conectar o onError — perdendo o evento. Um Image() novo, criado só no
  // client, garante que o handler está plugado antes do request começar.
  useEffect(() => {
    if (!photoPreview) return;
    let cancelled = false;
    const img = new window.Image();
    img.onload = () => { if (!cancelled) setPhotoLoadFailed(false); };
    img.onerror = () => { if (!cancelled) setPhotoLoadFailed(true); };
    img.src = photoPreview;
    return () => { cancelled = true; };
  }, [photoPreview]);

  const handleUseCurrentLocation = async () => {
    setGpsError('');
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGpsError('Geolocalização não disponível neste dispositivo');
      return;
    }
    setGpsLoading(true);
    try {
      const pos = await new Promise<GeolocationPosition>((res, rej) =>
        navigator.geolocation.getCurrentPosition(res, rej, { timeout: 8000, maximumAge: 60000 })
      );
      const { latitude, longitude } = pos.coords;
      // Nominatim/OSM dá o nome da rua (logradouro) — BigDataCloud (usado
      // antes) só dava bairro/cidade, informação bem mais rasa pra quem
      // procura o pet. Cai pro BigDataCloud só se o Nominatim falhar
      // (fora do ar, sem cobertura na zona) — CEP continua a alternativa
      // manual de sempre, pro caso do GPS falhar por completo.
      const reverseResult = await reverseGeocode(latitude, longitude);
      const formatted = reverseResult ? formatReverseGeocodeResult(reverseResult) : null;
      if (formatted) {
        setLastSeenLocation(formatted);
        // Preenche o campo de CEP também quando o Nominatim devolve um —
        // pedido explícito do tutor: ver o CEP de onde está, não só a rua.
        const postcodeDigits = reverseResult?.postcode?.replace(/\D/g, '') ?? '';
        setCep(postcodeDigits.length === 8 ? `${postcodeDigits.slice(0, 5)}-${postcodeDigits.slice(5)}` : '');
        setCepError('');
      } else {
        const geoRes = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=pt`);
        const data = await geoRes.json();
        const parts = [data.locality, data.city, data.principalSubdivision].filter(
          (v: unknown, i: number, arr: unknown[]) => Boolean(v) && arr.indexOf(v) === i
        );
        if (parts.length) {
          setLastSeenLocation(parts.join(', '));
          setCep('');
          setCepError('');
        } else {
          setGpsError('Não foi possível identificar o endereço');
        }
      }
    } catch {
      setGpsError('Permita acesso à localização para usar esta opção');
    }
    setGpsLoading(false);
  };

  // Foto recusada: pedido gentil em vermelho, foto descartada (volta pra do perfil, se houver).
  const applyPhotoRejection = (message?: string) => {
    const keptProfilePhoto = Boolean(petPhotoUrl && !petPhotoUrl.startsWith('data:'));
    setPhotoIssue((message ?? notAPetPhotoMessage(pet.pet_name)) + (keptProfilePhoto ? ` Enquanto isso, mantivemos a foto do perfil de ${pet.pet_name}.` : ''));
    setPhotoPreview(keptProfilePhoto ? petPhotoUrl! : null);
    setPhotoLoadFailed(false);
    moderatedRef.current = null;
  };

  // Verifica a foto NO MOMENTO em que é escolhida (é aí que a pessoa a "sobe"): o aviso
  // aparece na hora, na tela da foto — sem esperar o toque em "Gerar alerta".
  const checkPhoto = async (dataUrl: string) => {
    const seq = ++checkSeqRef.current;
    setPhotoChecking(true);
    const r = await moderatePhoto(dataUrl);
    if (seq !== checkSeqRef.current) return;   // outra foto foi escolhida enquanto esta era verificada
    setPhotoChecking(false);
    if (r.outcome === 'rejected') { applyPhotoRejection(); return; }
    const unusable = r.outcome === 'error' ? unusablePhotoMessage(r.status ?? 0, pet.pet_name) : null;
    if (unusable) { applyPhotoRejection(unusable); return; }
    if (r.outcome === 'approved') moderatedRef.current = { preview: dataUrl, url: r.url, pendingNotice: null };
    if (r.outcome === 'pending') moderatedRef.current = { preview: dataUrl, url: null, pendingNotice: r.message ?? null };
    // 'error' (sem rede etc.): nada guardado — a verificação é refeita ao gerar o alerta
  };

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = ev.target?.result as string;
      setPhotoPreview(dataUrl); setPhotoLoadFailed(false); setPhotoIssue(null);
      moderatedRef.current = null;
      void checkPhoto(dataUrl);
    };
    reader.readAsDataURL(file);
  };

  // Modera a foto ANTES de gerar o cartaz: assim o aviso aparece na tela onde a
  // foto foi escolhida e a foto recusada nunca vai parar no cartaz.
  const moderatePhoto = useCallback(async (preview: string): Promise<{ outcome: PhotoUploadOutcome; url: string | null; message?: string; status?: number }> => {
    const _token = getToken();
    try {
      const upRes = await fetch('/api/missing-pets/upload-photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(_token ? { Authorization: `Bearer ${_token}` } : {}) },
        body: JSON.stringify({ photo_base64: preview }),
      });
      const upData = await upRes.json().catch(() => ({})) as { photo_url?: string; status?: string; message?: string };
      const outcome = classifyPhotoUpload(upRes.status, upData);
      if (outcome === 'approved') return upData.photo_url ? { outcome, url: upData.photo_url } : { outcome: 'error', url: null };
      if (outcome === 'pending') return { outcome, url: null, message: upData.message || 'Esta fotografia precisa de uma verificação adicional. Você pode enviar outra imagem.' };
      return { outcome, url: null, status: upRes.status };
    } catch {
      return { outcome: 'error', url: null };   // sem rede/servidor: o alerta segue, como antes
    }
  }, []);

  // Cria/atualiza o alerta — roda EM BACKGROUND depois que o cartaz já
  // apareceu na tela. Antes ficava na frente do desenho do cartaz e ainda
  // esperava o backend disparar todos os web-pushes → "cartaz demora demais".
  const submitAlert = useCallback(async (
    photoUrl: string | null,
    pendingNotice: string | null,
    geoLat: number | null,
    geoLng: number | null,
  ) => {
    if (submitInFlightRef.current) return;
    submitInFlightRef.current = true;

    const _token = getToken();

    // A foto já foi moderada ANTES de chegar aqui (generateCard) — recebe a URL pronta.
    setPhotoModerationNotice(pendingNotice);
    const resolvedPhotoUrl = photoUrl;
    const rememberPublicPath = async (res: Response) => {
      try {
        const data = await res.json() as { public_url?: string | null; public_slug?: string | null };
        const path = data.public_url || (data.public_slug ? `/pet-perdido/${data.public_slug}` : null);
        if (path?.startsWith('/pet-perdido/')) setPublicPath(path);
      } catch { /* sem o endereço, o compartilhamento usa o link genérico */ }
    };

    try {
      if (isEditMode && editAlertId) {
        const patchRes = await fetch(`/api/missing-pets/${editAlertId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...(_token ? { Authorization: `Bearer ${_token}` } : {}) },
          body: JSON.stringify({
            contact: contact.trim() || null,
            last_seen_location: lastSeenLocation.trim() || null,
            characteristics: characteristics.trim() || null,
            missing_date: missingDate || null,
            missing_time: missingTime || null,
            radius_km: liveRadius.km,
          }),
        });
        if (patchRes.ok) { void rememberPublicPath(patchRes); setAlertSent(true); onAlertSaved?.(); }
      } else {
        const checkRes = await fetch('/api/missing-pets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(_token ? { Authorization: `Bearer ${_token}` } : {}) },
          credentials: 'include',
          body: JSON.stringify({
            pet_id: pet.pet_id,
            pet_name: pet.pet_name,
            species: pet.species,
            breed: (pet as unknown as { breed?: string }).breed ?? null,
            characteristics: characteristics.trim() || null,
            contact: contact.trim(),
            last_seen_location: lastSeenLocation.trim() || null,
            lat: geoLat ?? null,
            lng: geoLng ?? null,
            radius_km: liveRadius.km,
            missing_date: missingDate,
            missing_time: missingTime,
            photo_url: resolvedPhotoUrl,
          }),
        });
        if (checkRes.status === 409) {
          setAlertBlocked(true);
          setStep('form');
          submitInFlightRef.current = false; // deixa o dono corrigir e tentar de novo
          return;
        }
        if (checkRes.ok) { void rememberPublicPath(checkRes); setAlertSent(true); onAlertSaved?.(); }
      }
    } catch {
      // Falha de rede: libera a trava para permitir nova tentativa manual.
      submitInFlightRef.current = false;
    }
  }, [onAlertSaved, pet, contact, lastSeenLocation, characteristics, missingDate, missingTime, liveRadius, isEditMode, editAlertId]);

  const generateCard = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setGenerating(true);
    setAlertBlocked(false);
    setPhotoIssue(null);
    setGpsError('');

    // 0) Localização é OBRIGATÓRIA pra criar o alerta (decisão de produto
    //    08/10/2026): sem coordenada real não tem centro pra calcular o
    //    raio, e um alerta sem raio definido não pode disparar push "sem
    //    freio" pra qualquer um. Edição não pede de novo — o alerta já
    //    nasceu com uma localização e o PATCH não reenvia lat/lng.
    let geoLat: number | null = null;
    let geoLng: number | null = null;
    if (!isEditMode) {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        setGpsError('Precisamos da sua localização pra criar o alerta. Ative o GPS e tente de novo.');
        setGenerating(false);
        return;
      }
      try {
        const pos = await new Promise<GeolocationPosition>((res, rej) =>
          navigator.geolocation.getCurrentPosition(res, rej, { timeout: 8000, maximumAge: 60000 })
        );
        geoLat = pos.coords.latitude;
        geoLng = pos.coords.longitude;
      } catch {
        setGpsError('Permita o acesso à localização pra criar o alerta — é o que garante que o aviso chegue pra quem está perto.');
        setGenerating(false);
        return;
      }
    }

    // 1) Foto nova? Passa pela moderação ANTES do cartaz. Recusada: fica no
    //    formulário, com o pedido gentil em vermelho, e volta pra foto do perfil
    //    (ou pra "Falta: foto") — a foto recusada nunca vira cartaz.
    let photoUrlForAlert: string | null = petPhotoUrl && !petPhotoUrl.startsWith('data:') ? petPhotoUrl : null;
    let pendingNotice: string | null = null;
    if (photoPreview && photoPreview.startsWith('data:')) {
      const cached = moderatedRef.current?.preview === photoPreview ? moderatedRef.current : null;
      if (cached) {
        if (cached.url) photoUrlForAlert = cached.url;
        pendingNotice = cached.pendingNotice;
      } else {
        const moderated = await moderatePhoto(photoPreview);
        const unusable = moderated.outcome === 'error' ? unusablePhotoMessage(moderated.status ?? 0, pet.pet_name) : null;
        if (moderated.outcome === 'rejected' || unusable) {
          applyPhotoRejection(unusable ?? undefined);
          setGenerating(false);
          return;
        }
        if (moderated.outcome === 'approved') photoUrlForAlert = moderated.url;
        if (moderated.outcome === 'pending') pendingNotice = moderated.message ?? null;
      }
    }

    const W = 1080;
    const H = 1350;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) { setGenerating(false); return; }

    ctx.fillStyle = '#14100E';
    ctx.fillRect(0, 0, W, H);

    const headerH = 124;
    ctx.fillStyle = '#C0392B';
    ctx.fillRect(0, 0, W, headerH);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(0, headerH - 3, W, 3);

    ctx.font = '900 56px Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.letterSpacing = '6px';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('🚨  DESAPARECIDO', 48, 85);

    const [yr, mo, dy] = missingDate.split('-');
    const dateLabel = `${dy}/${mo}/${yr} às ${missingTime}`;
    ctx.font = '400 26px Arial, sans-serif';
    ctx.letterSpacing = '0px';
    ctx.fillStyle = 'rgba(255,255,255,0.80)';
    ctx.textAlign = 'right';
    ctx.fillText(dateLabel, W - 48, 85);

    const photoY = headerH;
    const photoH = 660;

    if (photoPreview) {
      try {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        await new Promise<void>((res, rej) => {
          img.onload = () => res(); img.onerror = () => rej();
          img.src = photoPreview;
        });
        const scale = Math.max(W / img.naturalWidth, photoH / img.naturalHeight);
        const sw = W / scale;
        const sh = photoH / scale;
        const sx = (img.naturalWidth - sw) / 2;
        const sy = (img.naturalHeight - sh) / 3;
        ctx.drawImage(img, sx, sy, sw, sh, 0, photoY, W, photoH);
      } catch {
        const g = ctx.createLinearGradient(0, photoY, 0, photoY + photoH);
        g.addColorStop(0, '#3A1A10'); g.addColorStop(1, '#180A05');
        ctx.fillStyle = g; ctx.fillRect(0, photoY, W, photoH);
        ctx.font = '140px serif'; ctx.textAlign = 'center';
        ctx.fillText(speciesPosterEmoji(pet.species), W / 2, photoY + 370);
      }
    } else {
      const g = ctx.createLinearGradient(0, photoY, 0, photoY + photoH);
      g.addColorStop(0, '#2A1208'); g.addColorStop(1, '#0E0604');
      ctx.fillStyle = g; ctx.fillRect(0, photoY, W, photoH);
      ctx.font = '120px serif'; ctx.textAlign = 'center';
      ctx.fillText(speciesPosterEmoji(pet.species), W / 2, photoY + 340);
      ctx.font = '400 30px Arial, sans-serif';
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.fillText('Sem foto — adicione uma foto do pet', W / 2, photoY + 470);
    }

    const vg = ctx.createLinearGradient(0, photoY + photoH - 220, 0, photoY + photoH);
    vg.addColorStop(0, 'rgba(20,16,14,0)');
    vg.addColorStop(1, 'rgba(20,16,14,0.92)');
    ctx.fillStyle = vg; ctx.fillRect(0, photoY + photoH - 220, W, 220);

    if (lastSeenLocation) {
      const pillText = lastSeenLocation;
      ctx.font = '500 28px Arial, sans-serif';
      ctx.textAlign = 'left';
      const pillW = Math.min(ctx.measureText(pillText).width + 84, W - 80);
      ctx.fillStyle = 'rgba(0,0,0,0.68)';
      roundRect(ctx, 48, photoY + photoH - 76, pillW, 56, 28);
      ctx.fill();
      ctx.fillStyle = '#FF4444';
      ctx.beginPath(); ctx.arc(80, photoY + photoH - 48, 9, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.90)';
      ctx.fillText(pillText, 104, photoY + photoH - 36);
    }

    const infoY = photoY + photoH + 24;
    ctx.textAlign = 'left';
    ctx.font = '900 100px Arial, sans-serif';
    ctx.fillStyle = '#F5EFE6';
    ctx.letterSpacing = '-2px';
    ctx.fillText(pet.pet_name.toUpperCase(), 56, infoY + 86);

    ctx.font = '400 32px Arial, sans-serif';
    ctx.fillStyle = '#786050';
    ctx.letterSpacing = '3px';
    const speciesTitle = speciesLabel(pet.species, 'Cão').toUpperCase();
    const breedVal = (pet as unknown as { breed?: string }).breed || '';
    ctx.fillText(`${speciesTitle}${breedVal ? ` · ${breedVal.toUpperCase()}` : ''}`, 56, infoY + 136);

    // "Características únicas" NUNCA vão pro cartaz: o campo é "só você sabe"
    // (o tutor pode guardar ali um detalhe pra conferir quem diz ter achado o
    // pet). Só o backend usa, na comparação de fotos por IA.
    const contactY = infoY + 196;
    ctx.letterSpacing = '0px';
    ctx.fillStyle = 'rgba(192,57,43,0.14)';
    roundRect(ctx, 56, contactY, W - 112, 90, 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(192,57,43,0.36)';
    ctx.lineWidth = 1.5;
    roundRect(ctx, 56, contactY, W - 112, 90, 14);
    ctx.stroke();
    ctx.fillStyle = '#F5EFE6';
    ctx.font = '700 44px Arial, sans-serif';
    ctx.fillText(`📱  ${contact || '(00) 00000-0000'}`, 92, contactY + 62);
    ctx.fillStyle = '#786050';
    ctx.font = '400 26px Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('WHATSAPP', W - 80, contactY + 62);

    const stripY = H - 112;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#0D0B09';
    ctx.fillRect(0, stripY, W, 112);
    ctx.fillStyle = 'rgba(192,57,43,0.25)';
    ctx.fillRect(0, stripY, W, 2);
    ctx.fillStyle = '#F5EFE6';
    ctx.font = '900 44px Arial, sans-serif';
    ctx.letterSpacing = '1px';
    ctx.fillText('🐾  PETMOL', 56, stripY + 66);
    ctx.fillStyle = '#786050';
    ctx.font = '400 28px Arial, sans-serif';
    ctx.letterSpacing = '0px';
    ctx.fillText('petmol.com.br/achei-um-pet', 56, stripY + 100);

    setCardDataUrl(canvas.toDataURL('image/png'));
    setGenerating(false);
    setStep('card');

    // O cartaz já está na tela — cria/atualiza o alerta em background.
    void submitAlert(photoUrlForAlert, pendingNotice, geoLat, geoLng);
  }, [pet, petPhotoUrl, photoPreview, moderatePhoto, applyPhotoRejection, lastSeenLocation, missingDate, missingTime, contact, isEditMode, submitAlert]);

  const handleShare = useCallback(async (target: 'native' | 'download') => {
    if (!cardDataUrl) return;
    const res = await fetch(cardDataUrl);
    const blob = await res.blob();
    const fileName = `pet-sumido-${pet.pet_name.toLowerCase().replace(/\s+/g, '-')}.png`;
    const file = new File([blob], fileName, { type: 'image/png' });

    const canShareFiles =
      typeof navigator !== 'undefined' &&
      !!navigator.share &&
      (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] }));

    if (target === 'native' && canShareFiles) {
      try {
        await navigator.share({
          title: `${pet.pet_name} está desaparecido!`,
          text: `🚨 Ajude a encontrar ${pet.pet_name}! Contato: ${contact}. Acesse: ${shareLink}`,
          files: [file],
        });
        setShareSuccess(true);
        return;
      } catch {
        /* usuário cancelou OU share de arquivo indisponível — cai abaixo */
      }
    }

    // <a download> não funciona no WKWebView do app nativo → abre a imagem
    // em tela cheia pra o tutor segurar e "Salvar Imagem" (usa a permissão
    // NSPhotoLibraryAdd do Info.plist). Na web, o download normal.
    if (isNativeApp()) {
      setSavePosterOpen(true);
      return;
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = fileName; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setShareSuccess(true);
  }, [cardDataUrl, pet, contact, shareLink]);

  const hasPhoto = Boolean(photoPreview) && !photoLoadFailed;
  const hasContact = isValidBRPhone(contact);
  const hasLocation = lastSeenLocation.trim().length > 0;
  // Todo campo obrigatório entra aqui, exceto "Características" (observações
  // — a pedido do dono, fica sempre opcional). Local visto virou obrigatório
  // junto com foto/WhatsApp porque um alerta sem NENHUMA pista de onde
  // procurar ajuda pouco quem vê o card na região.
  const canGenerate = hasPhoto && hasContact && hasLocation;
  const missingParts = [!hasPhoto && 'foto', !hasContact && 'WhatsApp', !hasLocation && 'local visto'].filter(Boolean) as string[];

  return (
    <>
    <ActivationAskSheet
      open={locationAsk.open}
      icon={<MapPin className="h-5 w-5" strokeWidth={2.2} />}
      title="Ative sua localização"
      body="Pra você ser avisado na hora se um pet sumir perto de você — é exatamente pra isso que esta tela serve. Sem localização, você não recebe esses alertas."
      ctaLabel="Ativar localização"
      onActivate={() => requestLocationAndPersist()}
      onDismiss={locationAsk.dismiss}
    />
    <SheetShell open onClose={onClose} z={SHEET_Z.raised}>
      <SheetHeader
        title="Pet Sumido"
        subtitle={step === 'form' ? 'Fluxo independente de emergência' : 'Card gerado · compartilhe agora'}
        media={<SheetIcon tone="rose"><Siren className="h-5 w-5" strokeWidth={2.2} /></SheetIcon>}
        onClose={onClose}
      />

      {/* Só aparece quando um deep link explícito abriu direto na aba
          regional (push sobre o pet de outra pessoa) — o toque comum no
          botão "Pet Sumido" nunca passa por aqui, vai reto pro formulário. */}
      {!isEditMode && step === 'form' && initialSection === 'nearby' && (
        <div className="flex gap-2 border-b border-slate-100 px-5 py-2.5">
          <button
            type="button"
            onClick={() => setActiveSection('nearby')}
            className={`flex-1 rounded-xl py-2 text-[13px] font-bold transition-colors ${
              activeSection === 'nearby' ? 'bg-rose-100 text-rose-700' : 'text-slate-400'
            }`}
          >
            Perto de você{nearbyCount > 0 ? ` · ${nearbyCount}` : ''}
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('report')}
            className={`flex-1 rounded-xl py-2 text-[13px] font-bold transition-colors ${
              activeSection === 'report' ? 'bg-rose-100 text-rose-700' : 'text-slate-400'
            }`}
          >
            MEU PET SUMIU
          </button>
        </div>
      )}

      {/* Scrollable content */}
      <div className="flex-1 overflow-y-auto">

          {!isEditMode && step === 'form' && activeSection === 'nearby' && (
            <div className="px-5 py-5 pb-10">
              {nearbyContent ?? (
                <p className="py-8 text-center text-[13px] font-medium text-slate-400">
                  Nenhum pet sumido reportado na sua região agora.
                </p>
              )}
            </div>
          )}

          {(isEditMode || activeSection === 'report') && step === 'form' && (
            <div className="px-5 py-4 space-y-3 pb-10">

              {/* Hero: foto + identidade do pet — é o que faz alguém reconhecer o pet na rua */}
              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
                  Foto atual do pet <span className="text-red-500 normal-case font-semibold">obrigatório</span>
                </label>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className={`relative block w-full overflow-hidden rounded-3xl border-2 transition-all active:scale-[0.99] ${
                    hasPhoto ? 'border-emerald-300' : 'border-dashed border-red-300'
                  }`}
                  style={{ aspectRatio: '1.25 / 1' }}
                >
                  {hasPhoto ? (
                    <>
                      {/* Mesma proporção da foto do Perfil/Home
                          (HomePetHeader, 1.25:1) — pedido explícito: as
                          duas telas devem mostrar a foto do mesmo jeito.
                          Fundo desfocado da mesma foto preenche a caixa
                          sem cortar/dar zoom na foto real. */}
                      <img
                        src={photoPreview!}
                        alt=""
                        aria-hidden="true"
                        className="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-2xl"
                      />
                      <img
                        src={photoPreview!}
                        alt=""
                        className="absolute inset-0 h-full w-full object-contain"
                        onError={() => setPhotoLoadFailed(true)}
                      />
                    </>
                  ) : (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-red-50 px-6 text-center">
                      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-red-500 shadow-md ring-1 ring-red-100">
                        <CameraIcon className="h-8 w-8" />
                      </span>
                      <p className="text-[14px] font-bold text-red-500">
                        Carregue a foto mais atual de {pet.pet_name}
                      </p>
                      <p className="text-[11px] text-red-400">
                        Rosto visível e boa iluminação ajudam quem encontrar
                      </p>
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-4 pt-10 pb-3 flex items-end justify-between gap-3">
                    <div className="min-w-0 text-left">
                      <p className="truncate text-[17px] font-black leading-tight text-white drop-shadow-sm">{pet.pet_name}</p>
                      <p className="truncate text-[12px] text-white/80">
                        {speciesLabel(pet.species, 'Cão')}
                        {(pet as unknown as { breed?: string }).breed ? ` · ${(pet as unknown as { breed?: string }).breed}` : ''}
                      </p>
                    </div>
                    {/* Selo de câmera fixo — mesmo padrão universal de "editar foto" do
                        WhatsApp/Instagram, sempre visível independente do estado da foto */}
                    <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-white text-gray-700 shadow-lg ring-2 ring-white/70">
                      <CameraIcon className="h-5 w-5" />
                    </span>
                  </div>
                </button>
                <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handlePhotoChange} />
              </div>

              {/* Contato */}
              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
                  WhatsApp para contato <span className="text-red-500 normal-case font-semibold">obrigatório</span>
                </label>
                <input
                  type="tel"
                  inputMode="numeric"
                  value={contact}
                  onChange={e => setContact(formatBRPhoneInput(e.target.value))}
                  placeholder="(00) 00000-0000"
                  onFocus={() => setFocusedField('contact')}
                  onBlur={() => setFocusedField(null)}
                  className={`w-full border-2 rounded-2xl px-4 text-gray-900 placeholder-slate-500 outline-none transition-all ${
                    focusedField === 'contact' ? 'border-red-400 py-4 text-xl' : 'border-slate-400 py-2.5 text-[15px]'
                  }`}
                />
                <p className="text-[11px] text-slate-400 mt-1">Aparece no card compartilhado</p>
              </div>

              {/* Quando sumiu */}
              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
                  Quando desapareceu
                </label>
                <div className="flex gap-2">
                  <DateField
                    value={missingDate}
                    max={todayISO()}
                    onChange={(iso) => { setMissingDate(iso); setLiveRadius(calcAutoRadius(iso, missingTime, pet.species || 'dog')); }}
                    className="flex-1"
                    inputClassName="w-full border-2 border-slate-400 rounded-2xl px-4 py-2.5 pr-11 text-[15px] text-gray-900 tabular-nums outline-none focus:border-red-400 transition-colors"
                  />
                  <input
                    type="time"
                    value={missingTime}
                    onChange={e => { setMissingTime(e.target.value); setLiveRadius(calcAutoRadius(missingDate, e.target.value, pet.species || 'dog')); }}
                    className="w-[116px] border-2 border-slate-400 rounded-2xl px-4 py-2.5 text-[15px] text-gray-900 outline-none focus:border-red-400 transition-colors"
                    style={{ colorScheme: 'light' }}
                  />
                </div>
              </div>

              {/* Raio calculado */}
              <div className="bg-amber-50 border border-amber-100 rounded-2xl px-4 py-2.5 flex items-center gap-3">
                <span className="text-xl flex-shrink-0">📡</span>
                <div className="flex-1">
                  <p className="text-[13px] font-bold text-amber-800">
                    Raio de notificação: <span className="text-amber-700">{liveRadius.km} km</span>
                  </p>
                  <p className="text-[11px] text-amber-600 leading-tight">
                    {liveRadius.hoursElapsed > 0
                      ? `Cresce com o tempo, até o teto de ${liveRadius.capKm} km`
                      : 'Raio mínimo de 2 km — cresce com o tempo'}
                  </p>
                </div>
              </div>

              {/* Onde sumiu — CEP */}
              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
                  Onde desapareceu <span className="text-red-500 normal-case font-semibold">obrigatório</span>
                </label>
                <button
                  type="button"
                  onClick={handleUseCurrentLocation}
                  disabled={gpsLoading}
                  className="w-full mb-1.5 flex items-center justify-center gap-2 rounded-2xl border border-blue-100 bg-blue-50 py-2 text-[13px] font-bold text-blue-600 active:scale-[0.98] transition-all disabled:opacity-60"
                >
                  {gpsLoading ? '⏳ Localizando...' : '📍 Usar minha localização atual'}
                </button>
                {gpsError && <p className="text-[11px] text-red-500 font-semibold mb-1.5 text-center">{gpsError}</p>}
                <div className="relative mb-1.5">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={cep}
                    onChange={e => handleCepChange(e.target.value)}
                    placeholder="CEP (preenche o endereço automaticamente)"
                    onFocus={() => setFocusedField('cep')}
                    onBlur={() => setFocusedField(null)}
                    className={`w-full border-2 rounded-2xl px-4 pr-10 text-[15px] text-gray-900 placeholder-slate-500 outline-none transition-colors ${
                      focusedField === 'cep' ? 'border-red-400 py-4 text-xl' : 'border-slate-400 py-2.5'
                    }`}
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[13px]">
                    {cepLoading ? '⏳' : cep.replace(/\D/g, '').length === 8 && !cepError ? '✓' : null}
                  </span>
                </div>
                {cepError && <p className="text-[11px] text-red-500 font-semibold mb-1.5">{cepError}</p>}
                <input
                  type="text"
                  value={lastSeenLocation}
                  onChange={e => setLastSeenLocation(e.target.value)}
                  placeholder="Endereço (preenchido pelo CEP ou digitar)"
                  onFocus={() => setFocusedField('location')}
                  onBlur={() => setFocusedField(null)}
                  className={`w-full border-2 rounded-2xl px-4 text-[15px] text-gray-900 placeholder-slate-500 outline-none transition-colors ${
                    focusedField === 'location' ? 'border-red-400 py-4 text-lg' : 'border-slate-400 py-2.5'
                  }`}
                />
              </div>

              {/* Características */}
              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
                  Características únicas
                  <span className="normal-case font-normal text-slate-300 ml-1">(opcional) — só você sabe</span>
                </label>
                <textarea
                  value={characteristics}
                  onChange={e => setCharacteristics(e.target.value)}
                  placeholder={`Descreva o que faz ${pet.pet_name} único — cor dos olhos, manchas, coleira, cicatriz, comportamento...`}
                  rows={focusedField === 'characteristics' ? 5 : 2}
                  onFocus={() => setFocusedField('characteristics')}
                  onBlur={() => setFocusedField(null)}
                  className="w-full border-2 border-slate-400 rounded-2xl px-4 py-2.5 text-[15px] text-gray-900 placeholder-slate-500 outline-none focus:border-red-400 transition-colors resize-none leading-relaxed"
                />
                <p className="mt-1 text-[11px] text-slate-400 leading-snug">
                  🔒 Não aparece no cartaz nem para outras pessoas — só ajuda a comparar as fotos de quem achar {pet.pet_name}.
                </p>
              </div>

              {/* Info */}
              <div className="bg-rose-50 border border-rose-100 rounded-2xl px-4 py-2.5 flex gap-3">
                <span className="text-lg flex-shrink-0 mt-0.5">🚨</span>
                <p className="text-[12px] text-rose-600 leading-relaxed">
                  O PETMOL gera um <strong className="text-rose-700">card para Instagram e WhatsApp</strong> e envia um alerta push para usuários próximos.
                  Quem encontrar acessa <strong className="text-rose-700">petmol.com.br/achei-um-pet</strong>.
                </p>
              </div>

              {alertBlocked && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-center">
                  <p className="text-[13px] font-bold text-amber-700">Alerta já ativo para {pet.pet_name}</p>
                  <p className="text-[11px] text-amber-600 mt-0.5">Confirme que foi encontrado antes de criar um novo.</p>
                </div>
              )}
            </div>
          )}

          {step === 'card' && (
            <div className="px-5 py-5 space-y-4 pb-10">

              {/* Avisos primeiro: com o card (4:5) acima, ficavam abaixo da dobra e a pessoa nem via. */}
              {alertSent && (
                <div className="bg-emerald-50 border border-emerald-100 rounded-2xl px-4 py-3 flex items-center gap-3">
                  <span className="text-xl flex-shrink-0">✅</span>
                  <p className="text-[13px] font-semibold text-emerald-700">
                    {isEditMode
                      ? 'Alerta atualizado — a comunidade na região está sendo avisada'
                      : 'Alerta enviado — a comunidade PETMOL na região está sendo avisada'}
                  </p>
                </div>
              )}

              {alertSent && photoModerationNotice && (
                <div role="alert" className="bg-amber-50 border border-amber-100 rounded-2xl px-4 py-3 flex items-center gap-3">
                  <span className="text-xl flex-shrink-0">📷</span>
                  <p className="text-[12px] font-semibold text-amber-700">{photoModerationNotice}</p>
                </div>
              )}

              {cardDataUrl && (
                <div className="rounded-2xl overflow-hidden shadow-xl border border-gray-100">
                  <img src={cardDataUrl} alt="Card Pet Sumido" className="w-full block" style={{ aspectRatio: '4/5' }} />
                </div>
              )}

              {shareSuccess ? (
                <div className="bg-emerald-50 border border-emerald-100 rounded-2xl px-4 py-3 flex items-center gap-3">
                  <span className="text-xl flex-shrink-0">🎉</span>
                  <div>
                    <p className="font-bold text-emerald-700 text-[14px]">Card compartilhado!</p>
                    <p className="text-[12px] text-emerald-600">Poste em grupos de vizinhos, Instagram e Facebook.</p>
                  </div>
                </div>
              ) : (
                <div className="bg-rose-50 border border-rose-100 rounded-2xl px-4 py-3">
                  <p className="font-bold text-rose-600 text-[13px]">Compartilhe agora para maximizar o alcance</p>
                  <p className="text-[12px] text-rose-500 mt-0.5">Grupos de vizinhos, Instagram, Facebook e WhatsApp.</p>
                </div>
              )}

              {/* Botões de partilha */}
              <div className="space-y-2.5">
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => handleShare('native')}
                    className="col-span-2 flex items-center justify-center gap-2 py-4 bg-red-500 text-white rounded-2xl font-black text-[15px] shadow-md shadow-red-500/20 active:scale-[0.98] transition-all"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
                    </svg>
                    Compartilhar
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShare('download')}
                    className="flex items-center justify-center bg-gray-100 text-gray-500 rounded-2xl font-bold text-lg border border-gray-200 active:scale-[0.98] transition-all"
                    title="Salvar imagem"
                  >
                    ↓
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const txt = encodeURIComponent(`🚨 ${pet.pet_name} está desaparecido!\n📍 ${lastSeenLocation || 'Local a confirmar'}\n📱 Contato: ${contact}\n🔗 ${shareLink}`);
                      window.open(`https://wa.me/?text=${txt}`, '_blank', 'noopener,noreferrer');
                    }}
                    className="flex items-center justify-center gap-2 py-3.5 rounded-2xl font-bold text-[14px] bg-[#25D366]/10 text-[#25D366] border border-[#25D366]/25 active:scale-[0.98] transition-all"
                  >
                    <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current flex-shrink-0"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
                    WhatsApp
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const txt = encodeURIComponent(`🚨 ${pet.pet_name} está desaparecido! Contato: ${contact}`);
                      const url = encodeURIComponent(publicPath ? shareLink : 'https://petmol.com.br/achei-um-pet');
                      window.open(`https://t.me/share/url?url=${url}&text=${txt}`, '_blank', 'noopener,noreferrer');
                    }}
                    className="flex items-center justify-center gap-2 py-3.5 rounded-2xl font-bold text-[14px] bg-[#2AABEE]/10 text-[#2AABEE] border border-[#2AABEE]/25 active:scale-[0.98] transition-all"
                  >
                    <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current flex-shrink-0"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg>
                    Telegram
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => { setStep('form'); setShareSuccess(false); }}
                className="w-full py-3 rounded-2xl border-2 border-gray-200 text-gray-500 font-semibold text-[14px] bg-white active:scale-[0.98] transition-all"
              >
                Editar informações
              </button>

              <div className="bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 flex gap-3">
                <span className="text-lg flex-shrink-0 mt-0.5">🔗</span>
                <div>
                  <p className="font-bold text-slate-600 text-[13px]">petmol.com.br/achei-um-pet</p>
                  <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                    Qualquer pessoa que encontrar {pet.pet_name} pode avisar sem ter o app.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* CTA fixo — sempre visível, sem depender de rolar até o fim do form.
            Só na aba de reportar; "Perto de você" não tem CTA de geração. */}
        {step === 'form' && (isEditMode || activeSection === 'report') && (
          <div
            className="flex-shrink-0 border-t border-gray-100 bg-white px-5 pt-3"
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 12px)' }}
          >
            {photoIssue && (
              <div role="alert" className="mb-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-semibold leading-snug text-rose-700">
                📷 {photoIssue}
              </div>
            )}
            {!isEditMode && gpsError && (
              <div role="alert" className="mb-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-semibold leading-snug text-rose-700">
                📍 {gpsError}
              </div>
            )}
            {missingParts.length > 0 && (
              <p className="text-center text-[12px] text-slate-400 mb-2">
                Falta: {missingParts.length > 1
                  ? `${missingParts.slice(0, -1).join(', ')} e ${missingParts[missingParts.length - 1]}`
                  : missingParts[0]}
              </p>
            )}
            <button
              type="button"
              onClick={generateCard}
              disabled={!canGenerate || generating || photoChecking}
              className={`w-full py-4 rounded-2xl font-black text-[16px] transition-all active:scale-[0.98] ${
                canGenerate && !generating && !photoChecking
                  ? 'bg-red-500 text-white shadow-lg shadow-red-500/25'
                  : 'bg-gray-100 text-gray-300 cursor-not-allowed'
              }`}
            >
              {generating ? '⏳ Aguarde...' : photoChecking ? '🔎 Verificando a foto…' : isEditMode ? '📣 Salvar e reenviar alerta' : '🚨 Gerar alerta e card'}
            </button>
          </div>
        )}

        <canvas ref={canvasRef} className="hidden" />
      {savePosterOpen && cardDataUrl && (
        <div
          className="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-black/90 p-5"
          onClick={() => setSavePosterOpen(false)}
        >
          <p className="text-white text-center text-[15px] font-bold mb-1">
            Toque e segure na imagem
          </p>
          <p className="text-white/70 text-center text-[13px] mb-4">
            depois toque em <strong>&ldquo;Salvar Imagem&rdquo;</strong> ou <strong>&ldquo;Adicionar às Fotos&rdquo;</strong>
          </p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={cardDataUrl}
            alt={`Cartaz de ${pet.pet_name} desaparecido`}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[70vh] w-auto rounded-xl shadow-2xl"
          />
          <button
            type="button"
            onClick={() => setSavePosterOpen(false)}
            className="mt-5 px-6 py-2.5 rounded-full bg-white/15 text-white font-semibold text-[14px] active:scale-[0.98]"
          >
            Fechar
          </button>
        </div>
      )}
    </SheetShell>
    </>
  );
}
