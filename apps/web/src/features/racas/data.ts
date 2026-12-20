/**
 * Páginas de raça. Regra: todo número vem do padrão oficial da raça (CBKC/FCI) e todo cuidado de uma página
 * veterinária citada em `cuidadosFonte`. Onde a fonte não informa, a página não informa.
 */
export interface Raca {
  slug: string;
  nome: string;
  titulo: string;
  descricao: string;
  medidas: [rotulo: string, valor: string][];
  cuidados: [titulo: string, texto: string][];
  padraoId?: number;
  cuidadosFonte?: string;
}

const petmd = (s: string) => `https://www.petmd.com/dog/breeds/${s}`;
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
    descricao: 'Peso e altura do padrão da raça e os cuidados do dia a dia com o shih tzu: olhos, escovação e calor. Com fontes.',
    medidas: [['Peso ideal', '4,5 a 7,5 kg'], ['Altura máxima', '27 cm']],
    cuidados: [
      ['Olhos', 'São grandes e pedem atenção: mantenha a região limpa e seca. Vermelhidão, secreção ou o cão esfregando os olhos são motivo para falar com o veterinário.'],
      ['Pelo', 'O pelo comprido embaraça fácil: escove com frequência, de preferência todo dia. Muita gente prefere a tosa curta para facilitar.'],
      ['Calor', 'Tem focinho curto, o que aumenta o risco de superaquecer. Evite o calor forte do verão e deixe água fresca. Se ele tiver dificuldade para respirar, procure o veterinário na hora.'],
      ['Passeio', 'Por causa do formato do corpo e do focinho curto, prefira prender a guia no peitoral, não na coleira.'],
    ],
    padraoId: 835, cuidadosFonte: petmd('shih-tzu'),
  },
  {
    slug: 'golden-retriever', nome: 'Golden Retriever', titulo: 'Golden retriever: cuidados, pelo e exercício',
    descricao: 'Altura do padrão da raça e os cuidados com o golden retriever: escovação, exercício, quadril e tireoide. Com fontes.',
    medidas: [['Altura do macho', '56 a 61 cm'], ['Altura da fêmea', '51 a 56 cm']],
    cuidados: [
      ['Pelo', 'Escove pelo menos uma ou duas vezes por semana para reduzir a queda e evitar nós. O banho pede xampu suave.'],
      ['Exercício', 'Precisa de bastante atividade física e de desafios para a cabeça.'],
      ['Saúde', 'A raça pode ter displasia de quadril e tem predisposição a hipotireoidismo. Mantenha as consultas em dia.'],
    ],
    padraoId: 706, cuidadosFonte: petmd('golden-retriever'),
  },
  {
    slug: 'labrador', nome: 'Labrador Retriever', titulo: 'Labrador: exercício, pelo e orelhas',
    descricao: 'Altura do padrão da raça e os cuidados com o labrador: exercício diário, queda de pelo e orelhas. Com fontes.',
    medidas: [['Altura ideal do macho', '56 a 57 cm'], ['Altura ideal da fêmea', '54 a 56 cm']],
    cuidados: [
      ['Exercício', 'Em geral precisa de pelo menos uma hora de atividade por dia.'],
      ['Pelo', 'Solta bastante pelo: escove duas a três vezes por semana e dê banho de vez em quando.'],
      ['Orelhas', 'Tem tendência a infecção de ouvido. Coceira, cheiro ou vermelhidão pedem veterinário.'],
      ['Depois de brincar', 'Se as patas de trás ficarem moles depois de exercício ou agitação, pare e procure o veterinário.'],
    ],
    padraoId: 705, cuidadosFonte: petmd('labrador-retriever'),
  },
  {
    slug: 'pinscher', nome: 'Pinscher Miniatura', titulo: 'Pinscher: tamanho, peso e cuidados',
    descricao: 'Peso e altura do padrão da raça e os cuidados com o pinscher miniatura: pelo, atividade e joelhos. Com fontes.',
    medidas: [['Peso', '4 a 6 kg'], ['Altura', '25 a 30 cm']],
    cuidados: [
      ['Pelo', 'É curto e dá pouco trabalho: escovar uma vez por semana e passar um pano úmido costuma bastar. Evite banho demais.'],
      ['Atividade', 'Precisa de brincadeiras que ocupem o corpo e a cabeça, mesmo sem longas corridas.'],
      ['Saúde', 'Um dos problemas mais comuns é o deslocamento da patela (joelho). A raça também é mais sujeita à epilepsia: mancar ou ter convulsão é motivo de veterinário.'],
    ],
    padraoId: 205, cuidadosFonte: petmd('miniature-pinscher'),
  },
  {
    slug: 'yorkshire', nome: 'Yorkshire Terrier', titulo: 'Yorkshire: pelo, frio e alimentação do filhote',
    descricao: 'Peso do padrão da raça e os cuidados com o yorkshire: escovação, banho, frio e filhotes. Com fontes.',
    medidas: [['Peso', 'até 3,2 kg']],
    cuidados: [
      ['Pelo', 'Comprido, pede escovação diária; com tosa curta, uma vez por semana. Banho no máximo a cada duas semanas.'],
      ['Passeio', 'Duas caminhadas curtas e brincadeira em casa atendem bem. Use peitoral em vez de coleira.'],
      ['Frio', 'Não tolera bem o frio.'],
      ['Filhote', 'É mais sujeito à queda de açúcar no sangue e precisa comer com frequência. Fraqueza ou tremor: veterinário na hora.'],
    ],
    padraoId: 332, cuidadosFonte: petmd('yorkshire-terrier'),
  },
  {
    slug: 'spitz-alemao', nome: 'Spitz Alemão (Lulu da Pomerânia)', titulo: 'Spitz alemão e lulu da pomerânia: tamanhos e cuidados',
    descricao: 'As alturas de cada variedade do spitz alemão e os cuidados com o lulu da pomerânia. Com fontes.',
    medidas: [['Anão (Pomerânia)', '18 a 24 cm'], ['Pequeno', '24 a 30 cm'], ['Médio', '30 a 40 cm'], ['Grande', '40 a 50 cm']],
    cuidados: [
      ['Pelo do lulu', 'Escove ao menos duas ou três vezes por semana, e todo dia na época de troca. Banho a cada um ou dois meses, se não houver problema de pele.'],
      ['Passeio', 'Caminhadas curtas bastam. Use peitoral em vez de coleira: o lulu é sujeito a colapso de traqueia.'],
      ['Açúcar no sangue', 'O lulu tem risco maior que a média de hipoglicemia. Fraqueza ou tremor: veterinário na hora.'],
    ],
    padraoId: 427, cuidadosFonte: petmd('pomeranian'),
  },
  {
    slug: 'buldogue-frances', nome: 'Buldogue Francês', titulo: 'Buldogue francês: calor, respiração e passeio',
    descricao: 'Peso e altura do padrão da raça e os cuidados com o buldogue francês: calor, respiração e banho. Com fontes.',
    medidas: [['Peso do macho', '9 a 14 kg'], ['Peso da fêmea', '8 a 13 kg'], ['Altura do macho', '27 a 35 cm'], ['Altura da fêmea', '24 a 32 cm']],
    cuidados: [
      ['Calor e frio', 'O focinho achatado faz tolerar mal o calor e a umidade. Não deixe muito tempo no calor nem no frio.'],
      ['Respiração', 'Problemas nas vias respiratórias podem ser graves. Dificuldade para respirar é emergência.'],
      ['Passeio', 'Caminhadas curtas, de uns 15 minutos, são o ideal.'],
      ['Pele e pelo', 'Escovar uma vez por semana e banho a cada um ou dois meses. Fique atento à pele sensível e a infecção de ouvido.'],
    ],
    padraoId: 852, cuidadosFonte: petmd('french-bulldog'),
  },
  {
    slug: 'poodle', nome: 'Poodle', titulo: 'Poodle: os quatro tamanhos e os cuidados com o pelo',
    descricao: 'As alturas do poodle toy, miniatura, médio e grande e os cuidados com o pelo. Com fontes.',
    medidas: [['Toy', '24 a 28 cm'], ['Miniatura', '28 a 35 cm'], ['Médio', '35 a 45 cm'], ['Grande', '45 a 60 cm']],
    cuidados: [
      ['Pelo', 'Escove todo dia para não formar nós e conte com tosa profissional a cada seis a oito semanas.'],
      ['Poodle grande: exercício', 'O poodle grande precisa de uma a duas horas de atividade por dia.'],
      ['Poodle grande: saúde', 'Pode ter displasia de quadril e torção do estômago, que é emergência: barriga inchada e ânsia sem vomitar pedem veterinário na hora.'],
    ],
    padraoId: 868, cuidadosFonte: petmd('standard-poodle'),
  },
  {
    slug: 'pug', nome: 'Pug', titulo: 'Pug: calor, respiração, pele e peso',
    descricao: 'Peso ideal do padrão da raça e os cuidados com o pug: calor, respiração, dobras e passeio. Com fontes.',
    medidas: [['Peso ideal', '6,3 a 8,1 kg']],
    cuidados: [
      ['Calor', 'Não vai bem em clima muito quente nem com exercício intenso. Respiração pesada ou aflita: procure o veterinário ou uma emergência imediatamente.'],
      ['Passeio', 'Várias caminhadas curtas, de 15 a 20 minutos, costumam servir bem.'],
      ['Pele', 'As dobras pedem uma rotina de cuidado, e o pelo, escovação ao menos uma vez por semana.'],
    ],
    padraoId: 853, cuidadosFonte: petmd('pug'),
  },
  {
    slug: 'lhasa-apso', nome: 'Lhasa Apso', titulo: 'Lhasa apso: pelo comprido, olhos e calor',
    descricao: 'Altura do padrão da raça e os cuidados com o lhasa apso: escovação, banho, olhos e calor. Com fontes.',
    medidas: [['Altura ideal do macho', '25 cm'], ['Fêmea', 'um pouco menor']],
    cuidados: [
      ['Pelo', 'Solta pouco, mas exige trabalho: comprido, pede escovação diária. Banho mais ou menos uma vez por mês.'],
      ['Calor', 'Tem focinho curto: calor e umidade altos pedem cuidado.'],
      ['Saúde', 'A raça é sujeita a problemas nos olhos e a displasia renal. Mantenha as consultas em dia.'],
      ['Rotina', 'Caminhe e brinque todos os dias.'],
    ],
    padraoId: 833, cuidadosFonte: petmd('lhasa-apso'),
  },
];

export const getRaca = (slug: string) => RACAS.find((r) => r.slug === slug);
