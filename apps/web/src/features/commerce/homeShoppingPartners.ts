import { isAppClaimedStoreUrl, storeBridgeUrl } from './storeBridge';
import { isStoreNativeOpenUrl, isStoreNativeOpenUser, openStoreInNativeApp } from './storeNativeOpen';
import { Capacitor } from '@capacitor/core';
import { trackClick } from '@/lib/analytics/click';
import { showAppToast } from '@/features/interactions/userPromptChannel';
import { copyText } from '@/lib/clipboard';

export type HomeShoppingPartnerId = 'cobasi' | 'petz' | 'mercadolivre' | 'shopee' | 'amazon';

/**
 * Estado real da integração de afiliado do merchant — não confundir com
 * "a loja aparece na UI hoje". Ciclo de vida esperado:
 *  - pending   : cadastro/aprovação comercial em andamento, nada tecnicamente ligado
 *  - approved  : programa aprovado comercialmente, mas ainda não ligado em código
 *  - active    : ligado em código E com caminho monetizável real testável
 *  - disabled  : desativado deliberadamente (sem programa adequado no momento)
 */
export type AffiliateStatus = 'disabled' | 'pending' | 'approved' | 'active';

/**
 * Tipo de relação comercial do merchant — cada um precisa de tratamento
 * diferente (ver docs/AFFILIATES.md):
 *  - retailer    : varejista direto — produto → link afiliado do produto
 *  - marketplace : produto → oferta/publicação de um vendedor → link afiliado
 *                  (a oferta pode expirar/mudar; não é vínculo permanente com o GTIN)
 *  - service      : afiliação de serviço/plano, não de produto/GTIN (ex: plano de saúde)
 */
export type MerchantType = 'retailer' | 'marketplace' | 'service';

/**
 * Mecanismo pelo qual o merchant monetiza — cada rede/programa tem o seu,
 * não dá para tratar todos como se fossem iguais (ex: Cobasi/Shopee/Awin
 * NÃO usam necessariamente a mesma rede só por serem do mesmo setor).
 *  - fixed_store        : storefront afiliada fixa (sem deep link por produto)
 *  - product_deeplink   : link afiliado específico por produto/GTIN
 *  - search_template     : template de busca com ID de afiliado embutido
 *  - none                : mecanismo ainda não confirmado/documentado
 */
export type AffiliateMode = 'fixed_store' | 'product_deeplink' | 'search_template' | 'none';

export interface HomeShoppingPartner {
  id: HomeShoppingPartnerId;
  name: string;
  description: string;
  logoSrc: string;
  logoAlt: string;
  fallbackUrl?: string;
  directUrl?: string;
  /** Estado real da integração — ver AffiliateStatus. */
  affiliateStatus: AffiliateStatus;
  /** Tipo de relação comercial — ver MerchantType. */
  merchantType: MerchantType;
  /** Mecanismo de monetização do merchant — ver AffiliateMode. */
  affiliateMode: AffiliateMode;
  /** Este merchant tem (ou terá) link afiliado por produto/GTIN específico. */
  supportsProductDeepLink: boolean;
  /** Este merchant tem (ou terá) uma storefront/vitrine afiliada fixa para navegação geral. */
  supportsStorefrontAffiliate: boolean;
  /**
   * URL fixa da storefront afiliada (área geral "Lojas"), quando existir.
   * Nunca modificar/concatenar query nela — é a URL exata cadastrada no
   * programa do merchant (ex: Cobasi Minha Loja/MAIS).
   */
  storefrontAffiliateUrl?: string;
  /**
   * Monta a URL de busca afiliada dado um produto e o ID de afiliado.
   * Quando não definida, usa o comportamento padrão (fallbackUrl/directUrl).
   * O ID vem de NEXT_PUBLIC_AFFILIATE_{ID_MAIUSCULO}.
   *
   * Formatos por rede:
   *  - Awin feed : ofertas por GTIN exato no backend
   *  - Shopee Affiliates : URL base do painel (opaco, sem query)
   *  - ML Afiliados : affId=seuId na URL de busca
   *  - Cobasi NÃO usa este mecanismo — sua monetização real (Minha
   *    Loja/MAIS) é resolvida por services/price-service (CommerceEngine/
   *    CobasiProvider), não por AFF/buildAffiliateUrl. O buildAffiliateUrl
   *    da Cobasi abaixo é legado, nunca ligado por env var real.
   */
  buildAffiliateUrl?: (query: string, affiliateId: string) => string;
}

// ── Affiliate-only commerce ────────────────────────────────────────────────
// Em produção, as lojas expostas no app são controladas pelo catálogo central
// abaixo. O clique de produto tenta primeiro ofertas monetizáveis do backend;
// os links diretos aqui existem como navegação de loja quando não há oferta
// automática para aquele item.
const _affiliateOnlyOverride = process.env.NEXT_PUBLIC_AFFILIATE_ONLY_COMMERCE;
export const AFFILIATE_ONLY_COMMERCE: boolean =
  _affiliateOnlyOverride != null
    ? _affiliateOnlyOverride === 'true' || _affiliateOnlyOverride === '1'
    : process.env.NODE_ENV === 'production';

// ── IDs de afiliado lidos das env vars (bakeadas no build) ────────────────────
// Configure em .env.local ou no VPS /etc/petmol/petmol.env:
//   NEXT_PUBLIC_AFFILIATE_COBASI=https://www.lomadee.com/link/SEU_ID/_id_SEU_PROGRAMA/
//   NEXT_PUBLIC_AFFILIATE_SHOPEE=https://s.shopee.com.br/SUA_URL_AFILIADA
//   NEXT_PUBLIC_AFFILIATE_MERCADOLIVRE=https://www.mercadolivre.com.br/social/SUA_TAG?...
const DEFAULT_SHOPEE_AFFILIATE_URL = 'https://s.shopee.com.br/4AzW1leQcW';
// Amazon Associates (loja PETMOL). Link de busca com a tag de afiliado: a
// comissão vale para compras feitas após o clique (janela padrão da Amazon),
// sem API. Sobrescreva a tag com NEXT_PUBLIC_AMAZON_ASSOCIATE_TAG.
const AMAZON_ASSOCIATE_TAG = process.env.NEXT_PUBLIC_AMAZON_ASSOCIATE_TAG || 'pelmol-20';
const AMAZON_STOREFRONT_URL = `https://www.amazon.com.br/s?k=pet&tag=${encodeURIComponent(AMAZON_ASSOCIATE_TAG)}`;
const DEFAULT_MERCADOLIVRE_PROFILE_URL = 'https://meli.la/2ftAKx5';

const AFF: Record<HomeShoppingPartnerId, string | undefined> = {
  cobasi:       process.env.NEXT_PUBLIC_AFFILIATE_COBASI,
  petz:         undefined, // storefront fixa (storefrontAffiliateUrl abaixo), não usa este mecanismo
  mercadolivre: process.env.NEXT_PUBLIC_AFFILIATE_MERCADOLIVRE,
  shopee:       process.env.NEXT_PUBLIC_AFFILIATE_SHOPEE ?? DEFAULT_SHOPEE_AFFILIATE_URL,
  amazon:       undefined, // storefront fixa (storefrontAffiliateUrl), como a Petz
};

export const HOME_SHOPPING_PARTNERS: HomeShoppingPartner[] = [
  {
    id: 'cobasi',
    name: 'Cobasi',
    description: 'Ração e cuidados — 10% de desconto na primeira compra',
    logoSrc: '/partner-logos/cobasi.png',
    logoAlt: 'Cobasi',
    fallbackUrl: 'https://www.cobasi.com.br',
    // Programa real: Minha Loja Cobasi / Empreendedor MAIS — storefront fixa
    // confirmada e ligada (usada só pela área geral "Lojas", abaixo em
    // storefrontAffiliateUrl). O buildAffiliateUrl desta entrada é legado,
    // nunca ativado por env var real (ver comentário na interface acima).
    //
    // "Comprar novamente" de um produto específico NÃO usa este arquivo —
    // é resolvido dinamicamente por services/price-service (CommerceEngine/
    // CobasiProvider, GET /commerce/offers), via ProductAffiliateLink
    // cadastrado (modo "cached") ou UTM (modo "utm") — ver docs/AFFILIATES.md.
    //
    // Awin (rede) também lista a Cobasi como advertiser (17870, feed
    // disponível) — status comercial ainda 'pending' junto à Awin; não
    // confundir com o programa MAIS acima, que é o único de fato ligado
    // hoje. Ver services/price-service/src/awin_advertisers.py.
    //
    // 'active': único merchant hoje com mecanismo de fato ligado em código.
    affiliateStatus: 'active',
    merchantType: 'retailer',
    affiliateMode: 'product_deeplink',
    supportsProductDeepLink: true,
    supportsStorefrontAffiliate: true,
    storefrontAffiliateUrl: 'https://minhaloja.cobasi.com.br?utm_source=mais&utm_medium=maisplataforma&utm_campaign=lojapetmol',
    buildAffiliateUrl: (query, base) =>
      `${base}&url=${encodeURIComponent(`https://www.cobasi.com.br/busca?q=${encodeURIComponent(query)}`)}`,
  },
  {
    id: 'petz',
    name: 'Petz',
    description: 'Loja parceira PETMOL — cupom PETMOL, 10% de desconto',
    logoSrc: '/partner-logos/petz.png',
    logoAlt: 'Petz',
    // Programa próprio "Loja Parceira" (25/08/2026) — URL FIXA da vitrine,
    // sem busca/deep-link por produto (confirmado: a Petz não expõe isso).
    // Cupom PETMOL (10% off) é aplicado manualmente pelo tutor no
    // checkout — nunca embutido na URL. Deve espelhar o mesmo valor de
    // STOREFRONT_AFFILIATE_URLS["petz"] em affiliate_links.py (backend).
    //
    // REATIVADA 04/09/2026 (decisão de produto) como Loja Parceira +
    // cupom: a grade "Ou visite uma loja parceira" leva SEMPRE pra
    // https://www.petz.com.br/parceiro/PETMOL (nunca busca/produto —
    // ver openPetzPartnerStore) e copia o cupom PETMOL antes de abrir.
    // Isso não depende de /commerce/petz-direct-link nem do kill-switch
    // petz_publicly_disabled no backend (esse endpoint só alimenta o
    // "Ver na Petz" por produto específico, que continua desligado/
    // dormant até o programa oferecer deep link comprovadamente seguro —
    // ver PETZ_PARTNER_STORE_URL e openPetzPartnerStore abaixo).
    affiliateStatus: 'active',
    merchantType: 'retailer',
    affiliateMode: 'fixed_store',
    supportsProductDeepLink: false,
    supportsStorefrontAffiliate: true,
    storefrontAffiliateUrl: 'https://www.petz.com.br/parceiro/PETMOL',
  },
  {
    id: 'mercadolivre',
    name: 'Mercado Livre',
    description: 'Produtos pet de vários vendedores',
    logoSrc: '/partner-logos/mercadolivre.png',
    logoAlt: 'Mercado Livre',
    directUrl: 'https://lista.mercadolivre.com.br/pet',
    // REATIVADO (08/11/2026, decisão do dono): entra na grade "Ou visite uma
    // loja parceira" como vitrine fixa da conta de afiliado mohe4109227
    // (storefrontAffiliateUrl abaixo; o shortlink meli.la redireciona para
    // /social/mohe4109227 com matt_word/matt_tool dessa conta). Só vitrine:
    // NÃO liga busca/oferta por produto nem "comprar novamente" — os flags
    // do backend (mercadolivre_affiliate_enabled /
    // mercadolivre_public_offers_enabled) seguem como estão, e
    // QUICK_BUY_PARTNERS continua só com a Cobasi.
    //
    // Marketplace: ofertas por produto viveriam no backend via
    // MarketplaceOfferProvider("mercadolivre") com link oficial cadastrado.
    affiliateStatus: 'active',
    merchantType: 'marketplace',
    affiliateMode: 'fixed_store',
    supportsProductDeepLink: false,
    supportsStorefrontAffiliate: true,
    storefrontAffiliateUrl: DEFAULT_MERCADOLIVRE_PROFILE_URL,
    buildAffiliateUrl: (query, base) =>
      base.includes('{query}') ? base.replaceAll('{query}', encodeURIComponent(query)) : base,
  },
  {
    id: 'shopee',
    name: 'Shopee',
    description: 'Produtos pet com preços competitivos',
    logoSrc: '/partner-logos/shopee.png',
    logoAlt: 'Shopee',
    directUrl: 'https://shopee.com.br/search?keyword=pet',
    // Ofertas por produto vivem no backend via MarketplaceOfferProvider,
    // gated por SHOPEE_AFFILIATE_ENABLED. Esta URL direta é só fallback de
    // navegação para busca/loja quando não há oferta automática.
    affiliateStatus: 'active',
    merchantType: 'marketplace',
    affiliateMode: 'product_deeplink',
    supportsProductDeepLink: true,
    supportsStorefrontAffiliate: false,
    // NEXT_PUBLIC_AFFILIATE_SHOPEE deve ser uma URL oficial gerada no
    // painel da Shopee. Se ela contiver "{query}", substituímos pelo
    // termo buscado; se for um shortlink/storefront opaco, abrimos a URL
    // exatamente como veio, sem tentar inventar parâmetro.
    buildAffiliateUrl: (query, base) =>
      base.includes('{query}') ? base.replaceAll('{query}', encodeURIComponent(query)) : base,
  },
  {
    id: 'amazon',
    name: 'Amazon',
    description: 'Ração, acessórios e muito mais para o seu pet',
    logoSrc: '/partner-logos/amazon.svg',
    logoAlt: 'Amazon',
    directUrl: 'https://www.amazon.com.br/s?k=pet',
    // Só vitrine (cartão no rodapé da Loja), sem oferta/preço por produto.
    affiliateStatus: 'active',
    merchantType: 'marketplace',
    affiliateMode: 'fixed_store',
    supportsProductDeepLink: false,
    supportsStorefrontAffiliate: true,
    storefrontAffiliateUrl: AMAZON_STOREFRONT_URL,
  },
];

// URLs diretas só podem ser usadas em desenvolvimento. Em produção
// affiliate-only, ausência de link afiliado confirmado vira "sem URL" em
// vez de abrir uma busca que não remunera o PETMOL.
const DIRECT_SEARCH_URLS: Record<HomeShoppingPartnerId, (q: string) => string> = {
  cobasi:       (q) => `https://www.cobasi.com.br/busca?q=${encodeURIComponent(q)}`,
  // Petz não tem busca por produto — resolvePartnerUrl() sempre resolve
  // pela storefrontAffiliateUrl antes de chegar aqui; nunca de fato usado.
  petz:         () => 'https://www.petz.com.br/parceiro/PETMOL',
  mercadolivre: (q) => `https://lista.mercadolivre.com.br/${encodeURIComponent(q)}`,
  shopee:       (q) => `https://shopee.com.br/search?keyword=${encodeURIComponent(q)}`,
  amazon:       (q) => `https://www.amazon.com.br/s?k=${encodeURIComponent(q)}`,
};

// Cobasi's "Minha Loja"/"Mais" storefront (minhaloja.cobasi.com.br/paco)
// was tried here as a direct-affiliate alternative to Lomadee below, but
// reverse-engineered and ruled out for this use case: its own loader
// script (maisLoad.js) only reads utm_campaign to fetch a FIXED, pre-
// curated product showcase from a third-party API
// (api-seedmais.mais.com.br/api/Store/{campaign}) — it has no query/search
// parameter at all, so it can never deep-link to a specific product like
// "Comprar novamente" needs (confirmed by reading the actual loader
// script, not guessing). Also found that API currently returns 503 for
// the "petmol" campaign, so the store may not even be provisioned yet.
// Worth revisiting as a generic "visit our curated Cobasi picks" entry
// point once that's confirmed working — not as a replacement for
// per-product search.

/**
 * Resolve URL genérica de parceiro. Para produto específico, o caminho
 * correto é sempre /commerce/offers, que devolve link monetizado por
 * produto/GTIN. Esta função é só para loja/busca genérica.
 */
export function resolvePartnerUrl(
  partner: HomeShoppingPartner,
  query: string,
  _leadId: string,
): string | null {
  void _leadId;
  const affId = AFF[partner.id];

  // Afiliado de busca configurado → usa link rastreado diretamente.
  if (affId && partner.buildAffiliateUrl) {
    return partner.buildAffiliateUrl(query, affId);
  }

  // Storefront afiliada fixa confirmada.
  if (partner.storefrontAffiliateUrl) {
    return partner.storefrontAffiliateUrl;
  }

  if (AFFILIATE_ONLY_COMMERCE) {
    return null;
  }

  // Dev/local: permite URL direta para testar navegação sem credenciais.
  const buildDirect = DIRECT_SEARCH_URLS[partner.id];
  if (buildDirect) return buildDirect(query);

  if (partner.directUrl) return partner.directUrl;
  if (partner.fallbackUrl) return partner.fallbackUrl;
  return `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(query)}`;
}

export function isStandaloneInstalledApp(): boolean {
  if (typeof window === 'undefined') return false;
  const iosStandalone = (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  return iosStandalone || Boolean(window.matchMedia?.('(display-mode: standalone)').matches);
}

/**
 * Navigates to an external partner URL. Installed home-screen PWAs on iOS
 * (display-mode: standalone) have no tab chrome for window.open() to attach
 * to — WebKit spawns a separate modal browsing context that frequently
 * fails to finish loading the target URL, leaving the tutor looking at a
 * blank white screen with only a system "X" to close it (confirmed via a
 * real report: tapping "Comprar" inside Loja do Baby, landing on Cobasi,
 * then seeing exactly this instead of the product page). A normal full
 * navigation (location.href) is the standard workaround — standalone iOS
 * treats it as leaving the app to Safari, with Safari's own "back to
 * [App]" affordance, instead of trying to open a doomed popup window.
 * Regular (non-installed, e.g. desktop/Android Chrome tab) usage keeps
 * window.open, which isn't affected by this and lets the tutor return to
 * a still-open PETMOL tab instead of losing it.
 *
 * Inside the Capacitor native shell (iOS/Android), neither of the above
 * applies: the WebView has no chrome at all, so window.open/location.href
 * would just navigate the store's checkout INSIDE the app's own WebView —
 * exactly what the affiliate-link handoff must never do. @capacitor/browser
 * opens the partner in the system browser (SFSafariViewController / Chrome
 * Custom Tabs) instead, preserving the affiliate URL/UTM/SubIDs untouched.
 */
/** Hosts Cobasi/MAIS cujo link afiliado o app da Cobasi reivindica no
 *  Android (assetlinks.json de www.cobasi.com.br e minhaloja.cobasi.com.br
 *  = `com.root.cobasi.Activities`, `/*` — verificado 01/09/2026). Abrir um
 *  desses num Chrome Custom Tab PODE saltar pro app da Cobasi e a compra
 *  lá dentro não carrega o cookie da UTM MAIS → comissão perdida. */
const COBASI_AFFILIATE_HOSTS = ['www.cobasi.com.br', 'cobasi.com.br', 'minhaloja.cobasi.com.br', 'mais.app'];

export function isCobasiAffiliateUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && COBASI_AFFILIATE_HOSTS.includes(u.hostname);
  } catch {
    return false;
  }
}

/**
 * Ponte `/go/loja` — só no Android nativo. A página fica em petmol.com.br
 * e navega pra Cobasi por JS (`location.replace`); uma navegação-redirect
 * dentro de um browsing context não é elegível a App Link no Chrome, então
 * o Custom Tab não salta pro app da Cobasi e o tutor termina a compra no
 * navegador, onde o cookie da UTM MAIS vale. iOS não precisa
 * (SFSafariViewController nunca abre Universal Link); web/PWA não têm app
 * pra saltar. Ver docs/AFFILIATES.md.
 */
export function cobasiBridgeUrl(target: string): string {
  return storeBridgeUrl(target);
}

/**
 * Garante a etiqueta de afiliado em QUALQUER link de página da Amazon aberto pelo app (regra do dono: o link do PETMOL tem
 * que chegar inteiro, também quando cair no app nativo da Amazon). Só acrescenta quando o link da amazon.com.br NÃO tem
 * `tag`; link que já traz etiqueta (inclusive de outro programa/produto), encurtadores (amzn.to) e outras lojas passam
 * intactos.
 */
export function withAmazonTag(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || (u.hostname !== 'www.amazon.com.br' && u.hostname !== 'amazon.com.br')) return url;
    if (u.searchParams.get('tag')) return url;
    u.searchParams.set('tag', AMAZON_ASSOCIATE_TAG);
    return u.toString();
  } catch {
    return url;
  }
}

export function navigateToPartnerUrl(rawUrl: string, opts?: { title?: string }): void {
  const url = withAmazonTag(rawUrl);
  if (Capacitor.isNativePlatform()) {
    const platform = Capacitor.getPlatform?.();
    // Android: a Cobasi depende de cookie e o app dela o perderia; a ponte mantém o tutor no navegador (ver storeBridge.ts).
    // Mercado Livre, Shopee e Amazon levam a comissão NO LINK: podem abrir no app nativo (é o que o dono quer).
    const finalUrl = platform === 'android' && isAppClaimedStoreUrl(url) ? storeBridgeUrl(url) : url;
    const openSystem = () => { void import('@capacitor/browser').then(({ Browser }) => Browser.open({ url: finalUrl })); };
    // iPhone, só a conta do dono por enquanto: Mercado Livre, Shopee e Amazon abrem DIRETO no app nativo da loja, com o
    // link intacto, e o iOS mostra o "◀ PETMOL" no topo (ver storeNativeOpen.ts). Tutores: nada muda.
    if (platform === 'ios' && isStoreNativeOpenUrl(url)) {
      void (async () => {
        const host = (() => { try { return new URL(url).hostname; } catch { return ''; } })();
        const direct = await isStoreNativeOpenUser();
        void trackClick({ source: 'home', cta_type: 'shop_store_open_mode', target: host,
          metadata: { mode: direct ? 'native_app_direct' : 'system_browser' } });
        if (direct) { openStoreInNativeApp(url); return; }
        openSystem();
      })();
      return;
    }
    openSystem();
    return;
  }
  if (isStandaloneInstalledApp()) {
    window.location.href = url;
    return;
  }
  // window.open deve ser chamado sincronamente dentro do gesto do usuário —
  // por isso a analítica é disparada em background sem bloquear a abertura.
  window.open(url, '_blank', 'noopener');
}

export const PETZ_COUPON_CODE = 'PETMOL';

/**
 * Carrinho pré-montado da Petz (2 saltos: aplicarCupom → comprarAgora) DESLIGADO no cliente em 04/12/2026.
 * No app nativo ele abria uma WebView invisível e só a revelava ao chegar no carrinho (ou após 9s); a Petz passou a
 * recusar acessos automatizados (Access Denied), então o tutor via o app parado e depois uma tela vazia ("lenta e não
 * abre"). O caminho simples (ponte /go/petz → busca/vitrine + cupom copiado) é o que fica. O código do fluxo segue
 * aqui, intacto, para religar quando a Petz permitir: basta mudar para true.
 */
const PETZ_CART_PREFILL_ENABLED = false;

export const PETZ_PARTNER_STORE_URL = 'https://www.petz.com.br/parceiro/PETMOL';
const PETZ_ALLOWED_HOSTS = ['petz.com.br', 'www.petz.com.br'];

/** true só para uma URL https de petz.com.br (higiene / testes). */
export function isRealPetzUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && PETZ_ALLOWED_HOSTS.includes(u.hostname);
  } catch {
    return false;
  }
}

/**
 * Paths que a **AASA da Petz** reivindica
 * (`www.petz.com.br/.well-known/apple-app-site-association`, verificado
 * 29/08/2026): `/`, `/produto/*`, `/colecao/*`, `/minhas-assinaturas/*`.
 * Abrir qualquer um deles no iPhone — inclusive por `location.replace`
 * dentro do SFSafariViewController — faz o iOS entregar ao app da Petz,
 * que cai numa tela "DETALHES" quebrada (bug real reproduzido).
 *
 * `/busca` e `/parceiro/*` NÃO são reivindicados → seguros. Por isso o
 * "Ver na Petz" **nunca** manda pra `/produto/...`, sempre pra
 * `/busca?q=` (o produto aparece como 1º resultado) ou pra Loja Parceira.
 */
export function isPetzAppClaimedUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (!PETZ_ALLOWED_HOSTS.includes(u.hostname)) return false;
    const p = u.pathname;
    return (
      p === '/' ||
      p.startsWith('/produto/') ||
      p.startsWith('/colecao/') ||
      p.startsWith('/minhas-assinaturas/')
    );
  } catch {
    return false;
  }
}

/** Um destino da Petz só é utilizável na ponte se for URL real de
 *  petz.com.br E não estiver na AASA do app (senão o iOS intercepta). */
function isSafePetzTarget(url: string): boolean {
  return isRealPetzUrl(url) && !isPetzAppClaimedUrl(url);
}

/**
 * Endpoints legados Struts da loja da Petz usados no fluxo "carrinho
 * pré-montado" (`destination: 'cart'`, flag backend `petz_cart_prefill`):
 *  - `/aplicarCupom_Loja.html?cupom=PETMOL` — registra o cupom na sessão
 *  - `/comprarAgora_Loja.html?prod=<id>&qtde=1` — adiciona o produto e
 *    redireciona pro /checkout/cart (com o cupom já aplicado)
 * Descobertos por engenharia reversa 08/09/2026 (ver
 * docs/PETZ_COMMISSION_VALIDATION.md). Aceitos SÓ nesses dois paths
 * exatos — o backend é a fonte, mas validamos aqui de novo pra nunca
 * `Browser.open` uma URL inesperada.
 */
function isPetzCouponApplyUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' &&
      PETZ_ALLOWED_HOSTS.includes(u.hostname) &&
      u.pathname === '/aplicarCupom_Loja.html'
    );
  } catch {
    return false;
  }
}

function isPetzCartAddUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' &&
      PETZ_ALLOWED_HOSTS.includes(u.hostname) &&
      u.pathname === '/comprarAgora_Loja.html' &&
      /^\d+$/.test(u.searchParams.get('prod') ?? '')
    );
  } catch {
    return false;
  }
}

/**
 * Carrinho da Petz pré-montado (produto + cupom PETMOL aplicado) — SÓ no
 * app nativo. As 2 navegações Struts precisam rodar na MESMA sessão de
 * cookies. `@capacitor/browser` (SFSafariViewController) NÃO serve: no
 * iOS 11+ cada `Browser.open` é uma sessão nova, então o cupom
 * registrado no 1º hop some no 2º (confirmado num iPhone real 08/09).
 *
 * `@capgo/inappbrowser` abre UMA WKWebView persistente e deixa navegar
 * dentro dela (`setUrl`), então os 2 hops compartilham cookies — igual
 * às 2 navegações numa aba de navegador (comprovado). Fluxo:
 *   1. openWebView(couponApplyUrl, hidden) — registra o cupom, invisível
 *   2. setUrl(cartAddUrl) — adiciona o produto; a Petz redireciona pro
 *      /checkout/cart, ainda invisível
 *   3. quando a URL vira /checkout/cart → show() — o tutor vê o carrinho
 *      já com o produto e o cupom, e finaliza a compra ali mesmo
 * Timeout de segurança revela a WebView mesmo se algum passo travar.
 *
 * Retorna true se o fluxo assumiu a navegação; false → quem chamou deve
 * cair no fluxo normal (plugin ausente do binário nativo, erro, etc.).
 */
async function runPetzCartPrefill(couponApplyUrl: string, cartAddUrl: string): Promise<boolean> {
  let InAppBrowser: typeof import('@capgo/inappbrowser').InAppBrowser;
  let ToolBarType: typeof import('@capgo/inappbrowser').ToolBarType;
  try {
    ({ InAppBrowser, ToolBarType } = await import('@capgo/inappbrowser'));
  } catch {
    return false; // wrapper não empacotado
  }

  try {
    let revealed = false;
    const reveal = async () => {
      if (revealed) return;
      revealed = true;
      await InAppBrowser.show().catch(() => {});
    };

    const sub = await InAppBrowser.addListener('urlChangeEvent', ({ url }) => {
      // a Petz redireciona comprarAgora_Loja.html → /checkout/cart/<id>
      if (/\/checkout\/cart(\/|$|\?)/.test(url)) {
        void sub.remove().catch(() => {});
        void reveal();
      }
    });

    await InAppBrowser.openWebView({
      url: couponApplyUrl,
      hidden: true,
      title: 'Petz',
      toolbarType: ToolBarType.NAVIGATION,
      showReloadButton: true,
      preventDeeplink: true, // nunca deixa o app da Petz sequestrar a navegação
      isInspectable: false,
    });

    // hop 2 — aplicarCupom_Loja.html é uma página em branco rápida.
    await new Promise((r) => setTimeout(r, 1600));
    await InAppBrowser.setUrl({ url: cartAddUrl });

    // rede de segurança: revela mesmo se o urlChangeEvent do carrinho não vier.
    setTimeout(() => {
      void sub.remove().catch(() => {});
      void reveal();
    }, 9000);

    return true;
  } catch {
    // deixa o navegador aberto num estado ruim? melhor fechar e cair no fallback.
    await InAppBrowser.close().catch(() => {});
    return false;
  }
}

/**
 * Carrinho da Petz pré-montado no NAVEGADOR (desktop / Android) — mesmo
 * fluxo de 2 hops do app nativo, mas numa janela popup que a gente
 * controla:
 *   1. window.open(couponApplyUrl) DENTRO do gesto do clique → o popup
 *      navega top-level pra Petz e registra o cupom na sessão (cookie do
 *      navegador; SameSite=Lax é OK porque é navegação top-level).
 *   2. ~2,2s depois: popup.location = cartAddUrl → 2ª navegação top-level
 *      na MESMA janela / mesmo cookie jar → a Petz adiciona o produto e
 *      cai no /checkout/cart com o cupom já aplicado.
 * A aba do PETMOL fica intacta. Popup bloqueado → devolve false.
 *
 * NÃO serve pra PWA instalado no iOS (standalone): lá window.open abre no
 * Safari, num contexto separado que não dá pra re-navegar — quem chama
 * pula esse caminho e cai no fallback (busca + cupom copiado).
 */
function runPetzCartPrefillWeb(couponApplyUrl: string, cartAddUrl: string): boolean {
  if (typeof window === 'undefined' || typeof window.open !== 'function') return false;
  let popup: Window | null = null;
  try {
    // sem 'noopener' — precisamos do handle pra fazer o 2º hop.
    popup = window.open(couponApplyUrl, 'petz_cart_prefill');
  } catch {
    return false;
  }
  if (!popup) return false; // bloqueado pelo navegador

  window.setTimeout(() => {
    try {
      // escrever location numa janela cross-origin que abrimos É permitido
      // (só a leitura é bloqueada). Se falhar, o popup fica no
      // aplicarCupom — o cupom já foi registrado, aceitável.
      popup.location.href = cartAddUrl;
    } catch {
      /* noop */
    }
  }, 2200);

  return true;
}

/**
 * Ponte /go/petz — evita a interceptação pelo app da Petz (Universal Link
 * / App Link): a página fica em petmol.com.br (sem AASA) e navega pra Petz
 * só por JS (`location.replace`), pra um path NÃO reivindicado pela AASA
 * da Petz (`/busca`, `/parceiro/*`).
 *
 * `to`  = destino final na Petz, validado com `isSafePetzTarget`
 *         (petz.com.br real + fora da AASA — sem open-redirect).
 * `q`   = nome do produto — só exibição na ponte.
 */
export function petzBridgeUrl(target: string, productName?: string): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://www.petmol.com.br';
  const params = new URLSearchParams();
  if (target && isSafePetzTarget(target) && target !== PETZ_PARTNER_STORE_URL) {
    params.set('to', target);
  }
  const name = (productName ?? '').trim();
  if (name) params.set('q', name.slice(0, 120));
  const qs = params.toString();
  return `${origin}/go/petz${qs ? `?${qs}` : ''}`;
}

/**
 * Clique "Ver na Petz" / "Petz" (grade de lojas parceiras ou por produto).
 *
 * Por padrão abre a Loja Parceira — `PETZ_PARTNER_STORE_URL`
 * (`/parceiro/PETMOL`) — nunca `/produto/...` (a AASA da Petz o entrega ao
 * app numa tela quebrada). Com `preferSearch` (o backend decide via a flag
 * `petz_product_search_link`, default OFF) o destino passa a ser
 * `searchUrl` — a busca da Petz pelo produto (`/busca?q=...`, o produto
 * aparece na tela; `/busca` é AASA-safe). Nesse modo a comissão de 7% vem
 * do cupom `PETMOL` no carrinho ("Caminho B", comprovado em compra real
 * 29/08/2026), não do cookie. `productUrl` (`/produto/*`) continua na
 * assinatura só pra alimentar o nome exibido na ponte; nunca é destino.
 *
 * Por que `/parceiro/PETMOL` (modo padrão) também é o que dá o cupom
 * automático (investigação real no navegador, 29/08/2026 — ver
 * docs/PETZ_COMMISSION_VALIDATION.md): abrir essa URL por navegação
 * top-level grava um cookie first-party `petzPartner` em
 * www.petz.com.br (~30min, renovado a cada visita). Com o cookie:
 *  - cliente JÁ LOGADO na Petz: o campo de cupom no carrinho vem
 *    PRÉ-PREENCHIDO com PETMOL e os 10% são aplicados automaticamente —
 *    zero ação do cliente, o clipboard nem chega a ser necessário;
 *  - cliente DESLOGADO (maioria): a atribuição/comissão do Parceiro Petz
 *    já fica garantida pelo cookie mesmo assim, mas o campo de cupom NÃO
 *    vem pré-preenchido — precisa ser colado. É pra esse caso que existe
 *    o clipboard abaixo: copiar PETMOL aqui faz o "auto-fill" ser um
 *    Cmd+V no carrinho em vez de digitar o código na mão.
 * Não existe parâmetro de URL oficial que force login/pré-preenchimento —
 * o cookie só nasce da navegação pra essa URL exata; qualquer outro path
 * (busca, produto) NÃO grava esse cookie.
 *
 * Copia o cupom `PETMOL` pro clipboard — cobre o caso deslogado acima e
 * serve de reserva mesmo quando logado. Se o clipboard falhar (comum em
 * WebView sem gesto), a Petz abre do mesmo jeito — o cupom nunca bloqueia
 * a navegação — e o toast troca pra avisar o tutor a colar o cupom
 * manualmente; a ponte /go/petz também mostra o código pra copiar lá,
 * como segunda chance.
 *
 * Sempre via a ponte `/go/petz` (redirect JS — preserva a navegação
 * top-level que grava o cookie). Vale igual em web, PWA e
 * Capacitor. Retorna `true`/`false` conforme o cupom foi mesmo copiado —
 * quem chama usa isso pra registrar `coupon_copied` na analítica (nunca
 * assumido, sempre o que de fato aconteceu no clique).
 */
export async function openPetzPartnerStore(
  opts: {
    productUrl?: string | null;
    productName?: string | null;
    searchUrl?: string | null;
    /**
     * true → o destino passa a ser a BUSCA da Petz pelo produto
     * (`searchUrl`, normalmente `/busca?q=...` — o produto aparece na
     * tela). Quem decide é o backend, via a flag `petz_product_search_link`
     * (default OFF → este parâmetro chega false e o comportamento é
     * idêntico ao de sempre: vitrine `/parceiro/PETMOL`). Só é respeitado
     * se `searchUrl` for uma URL Petz segura (fora da AASA do app).
     */
    preferSearch?: boolean;
    /**
     * Par de URLs Struts do fluxo "carrinho pré-montado" (backend decide
     * via a flag `petz_cart_prefill`, só quando há `petz_product_id`).
     * SÓ no app nativo (Capacitor): `Browser.open(couponApplyUrl)` →
     * ~1,8s → `Browser.open(cartAddUrl)` (que cai no /checkout/cart com o
     * produto e o cupom PETMOL já aplicado — zero digitação). Fora do
     * app nativo, ou se qualquer uma falhar na validação, cai no fluxo
     * normal (busca/vitrine + clipboard). Ver
     * docs/PETZ_COMMISSION_VALIDATION.md.
     */
    couponApplyUrl?: string | null;
    cartAddUrl?: string | null;
  } = {},
): Promise<boolean> {
  const productName = (opts.productName ?? '').trim();
  // `/produto/*` NUNCA é destino — a AASA da Petz o entrega ao app, que
  // cai numa tela "DETALHES" quebrada (bug de 30/08, reconfirmado 08/09).
  void opts.productUrl;

  const searchUrl = (opts.searchUrl ?? '').trim();
  const couponApplyUrl = (opts.couponApplyUrl ?? '').trim();
  const cartAddUrl = (opts.cartAddUrl ?? '').trim();
  const hasPrefillPair =
    isPetzCouponApplyUrl(couponApplyUrl) && isPetzCartAddUrl(cartAddUrl);
  const canPrefillCart = PETZ_CART_PREFILL_ENABLED && hasPrefillPair;

  // Cupom no tempo do gesto (onClick) — a cópia COMEÇA aqui, mas NÃO se
  // espera por ela antes de navegar: `await` no clipboard gasta o gesto do
  // toque (o navegador bloqueia o `window.open` → "não redireciona") e, no
  // WebView do iOS, às vezes demora/trava (→ "sistema lento"). A navegação
  // sai na hora; o toast e o retorno `copied` vêm depois, com teto de 1,5s.
  const copyPromise: Promise<boolean> = Promise.race([
    copyText(PETZ_COUPON_CODE).catch(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1500)),
  ]);
  const finishCopy = async (): Promise<boolean> => {
    const copied = await copyPromise;
    if (copied) {
      showAppToast(`Cupom ${PETZ_COUPON_CODE} copiado — 10% OFF na Petz`, {
        tone: 'success',
        durationMs: 6000,
      });
    } else {
      showAppToast(`Use o cupom ${PETZ_COUPON_CODE} para 10% OFF`, {
        tone: 'neutral',
        durationMs: 6000,
      });
    }
    return copied;
  };

  // Carrinho pré-montado — SÓ no app nativo, numa única WKWebView
  // (`@capgo/inappbrowser`), pra os 2 hops Struts dividirem a mesma
  // sessão de cookies. Se o plugin não estiver no binário ou algo
  // falhar, `runPetzCartPrefill` devolve false e caímos no fluxo normal
  // (busca/vitrine + clipboard) abaixo.
  if (canPrefillCart && Capacitor.isNativePlatform()) {
    const took = await runPetzCartPrefill(couponApplyUrl, cartAddUrl).catch(() => false);
    if (took) return finishCopy();
  }

  // Carrinho pré-montado no navegador (desktop / Android): mesmo fluxo de
  // 2 hops, numa janela popup controlada. NÃO no PWA instalado do iOS
  // (standalone) — lá window.open escapa pro Safari e não dá pra
  // re-navegar; cai no fallback abaixo.
  if (
    canPrefillCart &&
    !Capacitor.isNativePlatform() &&
    !isStandaloneInstalledApp() &&
    runPetzCartPrefillWeb(couponApplyUrl, cartAddUrl)
  ) {
    return finishCopy();
  }

  // Fora do carrinho pré-montado: `destination: 'cart'` do backend vira
  // "prefira a busca" no fallback (o produto aparece na tela), senão a
  // vitrine fixa.
  const preferSearch = Boolean(opts.preferSearch) || (hasPrefillPair && Boolean(searchUrl));
  const target =
    preferSearch && searchUrl && isSafePetzTarget(searchUrl) ? searchUrl : PETZ_PARTNER_STORE_URL;

  navigateToPartnerUrl(petzBridgeUrl(target, productName || undefined));
  return finishCopy();
}

/**
 * Abre o parceiro em nova aba (ou navega diretamente, em PWA instalado —
 * ver navigateToPartnerUrl).
 */
export function openHomeShoppingPartner(
  partnerId: HomeShoppingPartnerId,
  query = 'pet shop',
): boolean {
  const partner = HOME_SHOPPING_PARTNERS.find((entry) => entry.id === partnerId);
  if (!partner) return false;

  const url = resolvePartnerUrl(partner, query, '');
  if (!url) {
    void trackClick({
      source: 'home',
      cta_type: 'shop_redirect_unavailable',
      target: partner.id,
      link_type: 'direct',
      metadata: { reason: 'missing_affiliate_url' },
    });
    return false;
  }
  if (partner.id === 'petz') {
    // Grade de lojas: sem produto específico → só Loja Parceira.
    void openPetzPartnerStore();
  } else {
    navigateToPartnerUrl(url);
  }

  // Analítica em background — não bloqueia a navegação
  void trackClick({
    source: 'home',
    cta_type: 'shop_redirect',
    target: partner.id,
    link_type: partnerGenericLinkType(partner.id),
  });
  return true;
}

export function partnerGenericLinkType(partnerId: HomeShoppingPartnerId): 'affiliate_search' | 'affiliate_store' | 'direct' {
  const partner = HOME_SHOPPING_PARTNERS.find((entry) => entry.id === partnerId);
  if (AFF[partnerId] && partner?.buildAffiliateUrl) return 'affiliate_search';
  if (partner?.storefrontAffiliateUrl) return 'affiliate_store';
  return 'direct';
}

/** Retorna true se o parceiro tem caminho genérico afiliado confirmado. */
export function partnerHasAffiliate(partnerId: HomeShoppingPartnerId): boolean {
  return partnerGenericLinkType(partnerId) !== 'direct';
}

/** Quantos parceiros têm link afiliado ativo (útil para debug/admin). */
export function countActiveAffiliates(): number {
  return HOME_SHOPPING_PARTNERS.filter((partner) => partnerHasAffiliate(partner.id)).length;
}

// ── Visibilidade comercial (affiliate-only) ────────────────────────────────
// O catálogo comercial atual do app é deliberadamente pequeno: Cobasi, Petz,
// Mercado Livre e Shopee. Zee Now/Zee Dog podem continuar existindo como
// fonte interna de feed/GTIN no backend, mas não entram nas áreas de
// loja/compra.

/**
 * Área geral "Lojas": qualquer merchant do catálogo atual aparece, salvo
 * desativação explícita.
 */
export function isPartnerVisibleInStoreArea(partner: HomeShoppingPartner): boolean {
  if (partner.affiliateStatus === 'disabled') return false;
  if (!AFFILIATE_ONLY_COMMERCE) return true;
  return partnerHasAffiliate(partner.id);
}

/**
 * Fluxos por busca de texto (QuickBuyRow — recompra rápida na Loja do Pet):
 * expõem o mesmo conjunto de lojas do catálogo atual.
 */
export function isPartnerVisibleForSearch(partner: HomeShoppingPartner): boolean {
  if (partner.affiliateStatus === 'disabled') return false;
  if (!AFFILIATE_ONLY_COMMERCE) return true;
  return partnerHasAffiliate(partner.id);
}

// ── "Ver em outras lojas" (Amazon · Mercado Livre · Shopee) ─────────────────────────────────────────────────────────
// Regra de ouro (dono, 15/11/2026): toda abertura sai pelo link de afiliado do PETMOL.
//  - Amazon: busca com o termo do produto; a etiqueta entra por navigateToPartnerUrl → withAmazonTag.
//  - Mercado Livre e Shopee: a comissão só vale pelo link curto de afiliado que o dono já usa na Loja do pet (o link curto
//    não carrega termo de busca). Abre o MESMO link da vitrine e copia o termo para o tutor colar na busca da loja.
//    Nenhum link é montado por parâmetro.
export type MoreStoreId = 'amazon' | 'mercadolivre' | 'shopee';
export const MORE_STORE_IDS: MoreStoreId[] = ['amazon', 'mercadolivre', 'shopee'];

export function moreStoreVisible(id: MoreStoreId): boolean {
  const partner = HOME_SHOPPING_PARTNERS.find((p) => p.id === id);
  if (!partner || !isPartnerVisibleInStoreArea(partner)) return false;
  // mesma regra da vitrine: a Amazon pode ficar escondida no app nativo (política de aprovação do app)
  if (id === 'amazon' && process.env.NEXT_PUBLIC_AMAZON_IN_APP === 'off' && Capacitor.isNativePlatform()) return false;
  return true;
}

/**
 * A MESMA abertura dos cartões de loja da Loja do pet (Cobasi/Mercado Livre/Shopee/Amazon): resolve o link de afiliado
 * do parceiro (resolvePartnerUrl), registra o clique e navega por navigateToPartnerUrl (mesmo comportamento no app, no iPhone
 * e no navegador). `term` só ajusta a BUSCA da Amazon (mesmo link, mesma etiqueta, só troca o `k`); Mercado Livre e Shopee
 * abrem o link curto de afiliado como sempre. Retorna se abriu.
 */
export function openPartnerAffiliateLink(
  partner: HomeShoppingPartner,
  opts: { petId?: string; surface: string; term?: string } = { surface: 'store_grid' },
): boolean {
  const url = resolvePartnerUrl(partner, '', '');
  const term = (opts.term ?? '').trim();
  void trackClick({
    source: 'home',
    cta_type: 'shop_partner_store_click',
    target: partner.id,
    link_type: partnerGenericLinkType(partner.id),
    pet_id: opts.petId,
    metadata: { opened: Boolean(url), surface: opts.surface, search_query: term },
  });
  if (!url) return false;
  let finalUrl = url;
  if (partner.id === 'amazon' && term) {
    try {
      const u = new URL(url);
      u.searchParams.set('k', term.slice(0, 120));   // mesmo link de afiliado (tag preservada), busca pelo produto
      finalUrl = u.toString();
    } catch { /* mantém o link original */ }
  }
  navigateToPartnerUrl(finalUrl, { title: partner.name });
  return true;
}

/** Abre uma das "outras lojas" pelo link de afiliado; ML/Shopee também copiam o termo (o link curto não leva busca). */
export async function openMoreStore(
  id: MoreStoreId,
  term: string,
  copyTerm: (text: string) => Promise<boolean>,
  opts: { petId?: string; surface?: string } = {},
): Promise<{ opened: boolean; copied: boolean }> {
  const partner = HOME_SHOPPING_PARTNERS.find((p) => p.id === id);
  if (!partner) return { opened: false, copied: false };
  const clean = term.trim();
  // só copia o termo se o link de afiliado existe (senão nada abre e o tutor ficaria com o clipboard trocado à toa)
  const copied = id !== 'amazon' && clean && resolvePartnerUrl(partner, '', '') ? await copyTerm(clean) : false;
  const opened = openPartnerAffiliateLink(partner, { petId: opts.petId, surface: opts.surface ?? 'more_stores', term: clean });
  return { opened, copied };
}

