/**
 * Páginas de raça. Regra: todo número vem do padrão oficial da raça (CBKC/FCI) e cada cuidado de saúde ou rotina
 * precisa constar em duas fontes veterinárias (`cuidadosFonte` e `pdsaFonte`). Onde a fonte não informa, a página não informa.
 */
import { fonteDoGato, GATOS } from './gatos';
import { GATOS_CFA } from './gatos-cfa';
import { PADROES } from './padroes';

export interface Raca {
  slug: string;
  nome: string;
  titulo: string;
  descricao: string;
  medidas: [rotulo: string, valor: string][];
  cuidados: [titulo: string, texto: string][];
  padraoId?: number;
  /** Gatos: perfil oficial da raça na FIFe. */
  fonte?: { nome: string; url: string };
  especie?: 'gato';
  cuidadosFonte?: string;
  pdsaFonte?: string;
}

const petmd = (s: string) => `https://www.petmd.com/dog/breeds/${s}`;
const pdsa = (s: string) => `https://www.pdsa.org.uk/pet-help-and-advice/looking-after-your-pet/puppies-dogs/${s}`;
export const padraoUrl = (id: number) => `https://cbkc.org/application/views/docs/padroes/padrao-raca_${id}.pdf`;

export const RACAS: Raca[] = [
  {
    slug: 'vira-lata', nome: 'Vira-lata (SRD)', titulo: 'Vira-lata: como cuidar do seu cão sem raça definida',
    descricao: 'O que acompanhar no vira-lata: peso com o veterinário, vacinas, vermífugo, ração e o que fazer se ele sumir.',
    medidas: [],
    cuidados: [
      ['Porte e peso', 'Não existe padrão de raça: cada vira-lata é de um jeito. Peça ao veterinário o peso ideal do seu e anote para comparar.'],
      ['Vacinas e vermífugo', 'Guarde a carteirinha e combine as datas com o veterinário. Ter um aviso marcado evita esquecer o reforço.'],
      ['Ração', 'Siga a tabela da embalagem pela faixa de peso e ajuste com o veterinário.'],
      ['Se ele sumir', 'Procure primeiro perto de casa, avise vizinhos e tenha uma foto recente à mão.'],
    ],
  },
  {
    slug: 'shih-tzu', nome: 'Shih Tzu', titulo: 'Shih tzu: o que cuidar no dia a dia',
    descricao: 'Peso e altura do padrão da raça e os cuidados com o shih tzu: olhos, escovação e respiração. Com fontes.',
    medidas: [['Peso ideal', '4,5 a 7,5 kg'], ['Altura máxima', '27 cm']],
    cuidados: [
      ['Olhos', 'Limpe com delicadeza a sujeira que junta nos cantos. Se notar vermelhidão ou o cão esfregando os olhos, fale com o veterinário.'],
      ['Pelo', 'Escove todos os dias para o pelo não formar nós.'],
      ['Respiração', 'O focinho curto pode causar problemas de respiração. Se ele tiver dificuldade para respirar, procure o veterinário na hora.'],
    ],
    padraoId: 835, cuidadosFonte: petmd('shih-tzu'), pdsaFonte: pdsa('small-dogs/shih-tzu'),
  },
  {
    slug: 'golden-retriever', nome: 'Golden Retriever', titulo: 'Golden retriever: cuidados, pelo e exercício',
    descricao: 'Altura do padrão da raça e os cuidados com o golden retriever: escovação, exercício e quadril. Com fontes.',
    medidas: [['Altura do macho', '56 a 61 cm'], ['Altura da fêmea', '51 a 56 cm']],
    cuidados: [
      ['Pelo', 'Escove pelo menos três vezes por semana, e mais na época de troca.'],
      ['Exercício', 'Precisa de bastante atividade física e de desafios para a cabeça, todos os dias.'],
      ['Saúde', 'A raça pode ter displasia de quadril. Mancar ou dificuldade para levantar pede veterinário.'],
    ],
    padraoId: 706, cuidadosFonte: petmd('golden-retriever'), pdsaFonte: pdsa('large-dogs/golden-retriever'),
  },
  {
    slug: 'labrador', nome: 'Labrador Retriever', titulo: 'Labrador: altura, exercício e pelo',
    descricao: 'Altura do padrão da raça e os cuidados do dia a dia com o labrador. Com fontes.',
    medidas: [['Altura ideal do macho', '56 a 57 cm'], ['Altura ideal da fêmea', '54 a 56 cm']],
    cuidados: [
      ['Exercício', 'Precisa de bastante exercício todos os dias.'],
      ['Pelo', 'Escove pelo menos uma vez por semana.'],
    ],
    padraoId: 705, cuidadosFonte: petmd('labrador-retriever'), pdsaFonte: pdsa('large-dogs/labrador-retriever'),
  },
  {
    slug: 'pinscher', nome: 'Pinscher Miniatura', titulo: 'Pinscher: tamanho, peso e cuidados',
    descricao: 'Peso e altura do padrão da raça e os cuidados com o pinscher miniatura: pelo, atividade e joelhos. Com fontes.',
    medidas: [['Peso', '4 a 6 kg'], ['Altura', '25 a 30 cm']],
    cuidados: [
      ['Pelo', 'É curto e dá pouco trabalho: uma escovada por semana costuma bastar.'],
      ['Atividade', 'É um cão cheio de energia, que gosta de brincar e explorar.'],
      ['Saúde', 'A raça pode ter deslocamento da patela (joelho). Se mancar, fale com o veterinário.'],
    ],
    padraoId: 205, cuidadosFonte: petmd('miniature-pinscher'), pdsaFonte: pdsa('small-dogs/miniature-pinscher'),
  },
  {
    slug: 'yorkshire', nome: 'Yorkshire Terrier', titulo: 'Yorkshire: peso e cuidado com o pelo',
    descricao: 'Peso do padrão da raça e o cuidado com o pelo do yorkshire. Com fontes.',
    medidas: [['Peso', 'até 3,2 kg']],
    cuidados: [
      ['Pelo', 'Comprido, pede cuidado todos os dias para não embaraçar.'],
    ],
    padraoId: 332, cuidadosFonte: petmd('yorkshire-terrier'), pdsaFonte: pdsa('small-dogs/yorkshire-terrier'),
  },
  {
    slug: 'spitz-alemao', nome: 'Spitz Alemão (Lulu da Pomerânia)', titulo: 'Spitz alemão e lulu da pomerânia: tamanhos e cuidados',
    descricao: 'As alturas de cada variedade do spitz alemão e os cuidados com o lulu da pomerânia. Com fontes.',
    medidas: [['Anão (Pomerânia)', '18 a 24 cm'], ['Pequeno', '24 a 30 cm'], ['Médio', '30 a 40 cm'], ['Grande', '40 a 50 cm']],
    cuidados: [
      ['Pelo do lulu', 'Escove duas a três vezes por semana, e mais na época de troca.'],
      ['Passeio do lulu', 'Precisa de caminhada todos os dias.'],
      ['Respiração', 'O lulu pode ter colapso de traqueia, que atrapalha a respiração. Tosse persistente ou falta de ar pedem veterinário.'],
    ],
    padraoId: 427, cuidadosFonte: petmd('pomeranian'), pdsaFonte: pdsa('small-dogs/pomeranian'),
  },
  {
    slug: 'buldogue-frances', nome: 'Buldogue Francês', titulo: 'Buldogue francês: calor, respiração e passeio',
    descricao: 'Peso e altura do padrão da raça e os cuidados com o buldogue francês: calor, respiração e banho. Com fontes.',
    medidas: [['Peso do macho', '9 a 14 kg'], ['Peso da fêmea', '8 a 13 kg'], ['Altura do macho', '27 a 35 cm'], ['Altura da fêmea', '24 a 32 cm']],
    cuidados: [
      ['Calor', 'O focinho achatado faz ele esquentar depressa. Evite exercício no calor.'],
      ['Respiração', 'Os problemas respiratórios podem ser graves. Dificuldade para respirar pede veterinário na hora.'],
      ['Passeio', 'Prefira caminhadas curtas, divididas ao longo do dia.'],
      ['Pele e pelo', 'Uma escovada por semana e atenção à pele, principalmente nas dobras.'],
    ],
    padraoId: 852, cuidadosFonte: petmd('french-bulldog'), pdsaFonte: pdsa('small-dogs/french-bulldog'),
  },
  {
    slug: 'poodle', nome: 'Poodle', titulo: 'Poodle: os quatro tamanhos e os cuidados com o pelo',
    descricao: 'As alturas do poodle toy, miniatura, médio e grande e os cuidados com o pelo. Com fontes.',
    medidas: [['Toy', '24 a 28 cm'], ['Miniatura', '28 a 35 cm'], ['Médio', '35 a 45 cm'], ['Grande', '45 a 60 cm']],
    cuidados: [
      ['Pelo', 'Precisa de cuidado todos os dias, além de tosa profissional de tempos em tempos.'],
      ['Exercício', 'Precisa se exercitar todos os dias.'],
      ['Poodle grande: saúde', 'Pode ter displasia de quadril e torção do estômago, que é emergência veterinária.'],
    ],
    padraoId: 868, cuidadosFonte: petmd('standard-poodle'), pdsaFonte: pdsa('large-dogs/poodle'),
  },
  {
    slug: 'pug', nome: 'Pug', titulo: 'Pug: calor, pele e passeio',
    descricao: 'Peso ideal do padrão da raça e os cuidados com o pug: calor, dobras da pele e passeio. Com fontes.',
    medidas: [['Peso ideal', '6,3 a 8,1 kg']],
    cuidados: [
      ['Calor', 'Sofre com o calor e com exercício intenso. Respiração pesada ou aflita pede veterinário na hora.'],
      ['Passeio', 'Várias caminhadas curtas ao longo do dia, sem exagero.'],
      ['Pele', 'Cuide das dobras da pele e escove pelo menos uma vez por semana.'],
    ],
    padraoId: 853, cuidadosFonte: petmd('pug'), pdsaFonte: pdsa('small-dogs/pug'),
  },
  {
    slug: 'lhasa-apso', nome: 'Lhasa Apso', titulo: 'Lhasa apso: pelo comprido e olhos',
    descricao: 'Altura do padrão da raça e os cuidados com o lhasa apso: escovação, olhos e exercício. Com fontes.',
    medidas: [['Altura ideal do macho', '25 cm'], ['Fêmea', 'um pouco menor']],
    cuidados: [
      ['Pelo', 'Comprido, pede escovação todos os dias para não formar nós.'],
      ['Olhos', 'A raça é sujeita a problemas nos olhos. Vermelhidão ou secreção pedem veterinário.'],
      ['Rotina', 'Precisa de exercício todos os dias.'],
    ],
    padraoId: 833, cuidadosFonte: petmd('lhasa-apso'), pdsaFonte: pdsa('small-dogs/lhasa-apso'),
  },
];

/** Padrões que a CBKC publica e a FCI não reconhece: American Bully, Pit Bull e Buldogue Americano. */
const SO_CBKC = [3, 4, 14];

/** As demais raças: só o que está no padrão oficial. */
const DO_PADRAO: Raca[] = PADROES.map(([id, slug, nome, medidas, pelo, temperamento]) => {
  const m = medidas ? medidas.split('|').map((x) => x.split('=') as [string, string]) : [];
  const temas = [m.some(([r]) => r.startsWith('Altura')) && 'altura', m.some(([r]) => r.startsWith('Peso')) && 'peso', 'pelo', temperamento && 'temperamento'].filter(Boolean) as string[];
  const lista = temas.length > 1 ? `${temas.slice(0, -1).join(', ')} e ${temas[temas.length - 1]}` : temas[0];
  const cuidados: Raca['cuidados'] = [];
  if (temperamento) cuidados.push(['Temperamento, segundo o padrão', `“${temperamento}”`]);
  cuidados.push(['Pelagem', pelo]);
  return { slug, nome, titulo: `${nome}: ${lista}`, descricao: `${lista.charAt(0).toUpperCase()}${lista.slice(1)} do ${nome}, segundo o padrão oficial da raça (${SO_CBKC.includes(id) ? 'CBKC' : 'CBKC/FCI'}).`, medidas: m, cuidados, padraoId: id };
});

const DE_GATOS: Raca[] = [...GATOS, ...GATOS_CFA].map(([ref, slug, nome, aparencia, temperamento, historia, medidas]) => {
  const cuidados: Raca['cuidados'] = [];
  if (aparencia) cuidados.push(['Aparência', aparencia]);
  if (temperamento) cuidados.push(['Temperamento', temperamento]);
  if (historia) cuidados.push(['História', historia]);
  const temas = [aparencia && 'aparência', temperamento && 'temperamento', historia && 'história'].filter(Boolean) as string[];
  const lista = temas.length > 1 ? `${temas.slice(0, -1).join(', ')} e ${temas[temas.length - 1]}` : temas[0];
  const fonte = fonteDoGato(ref);
  return {
    slug, nome, especie: 'gato', fonte: { nome: fonte.nome, url: fonte.url },
    titulo: `${nome}: ${lista} do gato`,
    descricao: `${lista.charAt(0).toUpperCase()}${lista.slice(1)} do gato ${nome}, segundo o perfil oficial da ${fonte.sigla}.`,
    medidas: medidas ? medidas.split('|').map((x) => x.split('=') as [string, string]) : [], cuidados,
  };
});

export const CAES: Raca[] = [...RACAS, ...DO_PADRAO].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
export const GATOS_RACAS: Raca[] = DE_GATOS.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

export const TODAS: Raca[] = [...CAES, ...GATOS_RACAS];
export const getRaca = (slug: string) => TODAS.find((r) => r.slug === slug);
