import type { Guide } from '../types';

export const alimentacaoGuides: Guide[] = [
  {
    slug: 'como-escolher-racao-ideal-cachorro',
    title: 'Como escolher a ração ideal para o seu cachorro',
    category: 'alimentacao',
    description:
      'Idade, porte, nível de atividade e condições de saúde definem a ração certa — não a embalagem mais bonita nem o maior preço. Um passo a passo prático.',
    summary:
      'A ração certa é a que combina com a fase de vida, o porte e o estado de saúde do cão, tem rótulo claro e cabe no orçamento de forma sustentável. Marca cara não é sinônimo de adequada, e trocar por impulso costuma sair caro.',
    publishedAt: '2026-08-30',
    updatedAt: '2026-08-30',
    readingTimeMinutes: 8,
    blocks: [
      {
        type: 'p',
        text: 'Escolher ração parece simples até você parar na frente da prateleira: dezenas de marcas, "premium", "super premium", "natural", "sem grãos", faixas de preço que variam três ou quatro vezes para o mesmo peso. A boa notícia é que a decisão se resume a poucos critérios objetivos. O resto é marketing.',
      },
      { type: 'h2', text: 'A resposta rápida', id: 'resposta-rapida' },
      {
        type: 'p',
        text: 'A ração ideal é a que atende quatro coisas ao mesmo tempo: é formulada para a fase de vida do cão (filhote, adulto ou sênior), é adequada ao porte dele, tem um rótulo que você consegue ler e entender, e tem um custo que você consegue manter todo mês sem apertar. Se uma ração falha em qualquer um desses pontos, ela não é a ideal — mesmo que seja a mais cara da loja.',
      },
      { type: 'h2', text: '1. Fase de vida', id: 'fase-de-vida' },
      {
        type: 'p',
        text: 'Filhotes precisam de mais energia, cálcio e fósforo por causa do crescimento. Adultos precisam de manutenção. Cães idosos costumam se beneficiar de fórmulas com menos calorias e ajustes que ajudam rins e articulações. Usar ração de adulto em filhote (ou o contrário) por meses seguidos é um erro real de nutrição, não um detalhe.',
      },
      {
        type: 'p',
        text: 'A transição de filhote para adulto normalmente acontece quando o cão atinge cerca de 90% do peso adulto esperado — o que é por volta de 10 a 12 meses em raças pequenas e pode passar de 18 meses em raças grandes. Na dúvida sobre o momento exato, o veterinário que acompanha o cão é quem tem o histórico de peso para dizer.',
      },
      { type: 'h2', text: '2. Porte', id: 'porte' },
      {
        type: 'p',
        text: 'Rações "raças pequenas" costumam ter croquete menor (mais fácil de mastigar para mandíbulas pequenas) e densidade calórica um pouco maior, porque cães pequenos comem pouco volume. Rações "raças grandes" ajustam minerais e às vezes incluem suporte articular, porque cães grandes têm mais carga sobre as juntas. Não é obrigatório seguir a linha de porte, mas ela existe por um motivo.',
      },
      { type: 'h2', text: '3. Como ler o rótulo sem ser nutricionista', id: 'rotulo' },
      {
        type: 'p',
        text: 'Você não precisa decorar tabela nutricional. Precisa saber onde olhar:',
      },
      {
        type: 'ul',
        items: [
          'Fase de vida e porte: tem que estar escrito claramente na frente da embalagem, não escondido.',
          'Primeiros ingredientes: a lista vem em ordem de quantidade. Uma fonte de proteína nomeada ("frango", "carne de frango") entre os primeiros itens é um bom sinal. "Farinha de vísceras" não é necessariamente ruim, mas termos vagos demais merecem atenção.',
          'Nível de garantia (proteína bruta, gordura, fibra, umidade): serve para comparar rações da mesma categoria entre si.',
          'Registro no Ministério da Agricultura (MAPA): toda ração vendida legalmente no Brasil tem. A ausência é um alerta grande.',
          'Recomendação de porção diária por peso: você vai usar isso todo dia. Se a tabela for confusa ou não existir, é um problema prático.',
        ],
      },
      {
        type: 'callout',
        tone: 'tip',
        text: '"Sem grãos" virou argumento de venda, mas dieta sem grãos não é automaticamente melhor. Para a maioria dos cães saudáveis não faz diferença. Só faz sentido se houver indicação veterinária específica.',
      },
      { type: 'h2', text: '4. Nível de atividade e peso atual', id: 'atividade' },
      {
        type: 'p',
        text: 'Um cão que corre no parque todo dia gasta mais energia do que um cão de apartamento que sai duas vezes por dia para a rua curta. Cães castrados tendem a gastar menos e ganhar peso mais fácil. Cães acima do peso se beneficiam de fórmulas "light" ou de controle de peso — mas a fórmula sozinha não resolve, o que resolve é a porção certa (veja o guia de porções).',
      },
      { type: 'h2', text: 'O custo entra na conta — e como comparar', id: 'custo' },
      {
        type: 'p',
        text: 'O preço da etiqueta engana. Uma ração mais concentrada rende mais gramas de energia por quilo, então o cão come menos por dia. O número que importa é o custo por dia de alimentação, não o preço do pacote. Um saco de R$ 200 que dura 45 dias é mais barato no uso do que um saco de R$ 150 que dura 25 dias.',
      },
      { type: 'tool', tool: 'custo-mensal-racao' },
      {
        type: 'p',
        text: 'Escolher a ração mais cara "por precaução" só faz sentido se você consegue manter essa compra todos os meses. Trocar de ração cara para barata de repente, no fim do mês, é justamente o que mais causa problema digestivo. Consistência vale mais do que categoria.',
      },
      { type: 'h2', text: 'Erros comuns', id: 'erros' },
      {
        type: 'ul',
        items: [
          'Trocar de ração toda hora atrás da "melhor" — cada troca é um risco de diarreia e o cão nunca se adapta a nada.',
          'Comprar por indicação de vizinho sem olhar fase de vida e porte.',
          'Ignorar a tabela de porção e medir "no olho" com um copo.',
          'Achar que ração cara dispensa consulta veterinária quando o cão tem alguma condição de saúde.',
          'Comprar saco grande demais para um cão pequeno — a ração perde qualidade antes de acabar.',
        ],
      },
      {
        type: 'checklist',
        title: 'Antes de comprar, confirme',
        items: [
          'A ração diz claramente a fase de vida (filhote / adulto / sênior)?',
          'É adequada ao porte do cão?',
          'Tem registro no MAPA e tabela de porção legível?',
          'O custo por dia cabe no orçamento todo mês, não só neste?',
          'Se o cão tem alguma condição de saúde, a escolha foi conversada com o veterinário?',
        ],
      },
      { type: 'h2', text: 'Conclusão', id: 'conclusao' },
      {
        type: 'p',
        text: 'A ração ideal é uma decisão de encaixe, não de status: fase de vida certa, porte certo, rótulo claro, custo sustentável. Depois de escolher, o próximo passo é medir a porção direito e guardar o saco corretamente — é aí que a maioria dos problemas de alimentação realmente aparece.',
      },
      {
        type: 'links',
        title: 'Depois de escolher a ração',
        items: [
          { slug: 'quanto-meu-cachorro-deve-comer-por-dia', label: 'Quanto o meu cachorro deve comer por dia?' },
        ],
      },
    ],
    tool: 'custo-mensal-racao',
    faq: [
      {
        question: 'Ração "super premium" é sempre melhor?',
        answer:
          'Não. As categorias comerciais ("premium", "super premium") não são definidas por lei de forma rígida. Uma ração de categoria mais alta costuma ser mais concentrada e ter ingredientes melhores, mas o que decide se ela é adequada para o seu cão é fase de vida, porte e saúde — não o rótulo de categoria.',
      },
      {
        question: 'Posso misturar ração seca com ração úmida?',
        answer:
          'Pode, e muita gente faz para aumentar a palatabilidade e a hidratação. O cuidado é somar as calorias das duas para não passar da porção diária total. Se a ração úmida for de uma condição específica (renal, por exemplo), isso precisa ser orientado pelo veterinário.',
      },
      {
        question: 'Cachorro pode comer ração de gato (ou o contrário)?',
        answer:
          'Não como dieta. Ração de gato tem mais proteína e alguns nutrientes em níveis que não são adequados para cães a longo prazo, e ração de cão não tem taurina suficiente para gatos. Um roubo pontual de petisco não é emergência, mas alimentação cruzada por semanas é.',
      },
    ],
    sources: [
      {
        label: 'Guias de nutrição para cães e gatos',
        publisher: 'WSAVA (World Small Animal Veterinary Association)',
        url: 'https://wsava.org/committees/global-nutrition-committee/',
      },
      {
        label: 'Registro de produtos para alimentação animal',
        publisher: 'Ministério da Agricultura e Pecuária (MAPA)',
        url: 'https://www.gov.br/agricultura/pt-br/assuntos/insumos-agropecuarios/insumos-pecuarios/alimentacao-animal',
      },
    ],
    relatedSlugs: ['quanto-tempo-dura-saco-de-racao', 'quanto-custa-alimentar-cachorro-por-mes', 'comparar-racoes-custo-diario'],
    vetContext: true,
  },

  {
    slug: 'quanto-tempo-dura-saco-de-racao',
    title: 'Quanto tempo dura um saco de ração? Calculadora e tabela',
    seoTitle: 'Quanto tempo dura um saco de ração? Calcule agora',
    seoDescription:
      'Informe o peso do saco e quanto o seu cão come por dia e veja na hora quantos dias a ração dura. Tem tabela pronta para sacos de 1 a 20 kg.',
    category: 'alimentacao',
    description:
      'Dá para calcular exatamente: peso do saco em gramas dividido pelo consumo diário. Use a calculadora e planeje a recompra antes de acabar.',
    summary:
      'A duração de um saco de ração é o peso dele em gramas dividido pelo consumo diário em gramas. Um saco de 7,5 kg com 200 g por dia dura cerca de 37 dias. Saber esse número evita ficar sem ração no fim de semana e ajuda a comprar o tamanho certo.',
    publishedAt: '2026-08-30',
    updatedAt: '2027-01-02',
    readingTimeMinutes: 4,
    blocks: [
      {
        type: 'p',
        text: 'Toda tutora e todo tutor já ficou sem ração num domingo à noite. A conta para nunca mais passar por isso é simples e você faz uma vez a cada compra.',
      },
      { type: 'h2', text: 'A fórmula', id: 'formula' },
      {
        type: 'p',
        text: 'Transforme o peso do saco em gramas (1 kg = 1.000 g) e divida pelo quanto o cão come por dia, também em gramas:',
      },
      {
        type: 'callout',
        tone: 'info',
        text: 'duração em dias = (peso do saco em kg × 1000) ÷ consumo diário em gramas',
      },
      {
        type: 'p',
        text: 'Exemplo: saco de 7,5 kg, cão come 200 g por dia. São 7.500 ÷ 200 = 37,5 dias. Ou seja, comprar um saco por mês deixa uma pequena folga; comprar a cada 40 dias já é arriscado.',
      },
      { type: 'tool', tool: 'duracao-saco-racao' },
      { type: 'h2', text: 'Onde encontrar o consumo diário', id: 'consumo-diario' },
      {
        type: 'p',
        text: 'O número de gramas por dia está na tabela de porção da embalagem, na coluna do peso do cão. Essa tabela é uma referência de manutenção para um cão adulto com atividade média — cães muito ativos, filhotes em crescimento ou cães que precisam perder peso podem ter uma porção diferente, e nesse caso a orientação vem do veterinário.',
      },
      {
        type: 'callout',
        tone: 'tip',
        text: 'Se o cão come duas refeições por dia, o consumo diário é a soma das duas, não o valor de uma refeição.',
      },
      { type: 'h2', text: 'Por que o tamanho do saco importa', id: 'tamanho-saco' },
      {
        type: 'p',
        text: 'Sacos grandes costumam ter preço por quilo menor, então parece sempre vantajoso comprar o maior. Mas depois de aberta, é comum fabricantes orientarem o consumo em algumas semanas (4 a 6 é o prazo mais citado; o certo é o da embalagem da sua ração) — a gordura da fórmula oxida em contato com o ar e o cão pode passar a recusar. Se um saco de 15 kg vai levar dois meses para acabar na casa de um cão pequeno, parte dele vai ser consumida já sem frescor. Para cães pequenos, o "desconto" do saco grande pode virar desperdício.',
      },
      {
        type: 'table',
        caption: 'Referência: quanto tempo cada saco dura conforme o consumo diário',
        headers: ['Consumo diário', 'Saco 3 kg', 'Saco 7,5 kg', 'Saco 15 kg'],
        rows: [
          ['80 g/dia', '~37 dias', '~93 dias', '~187 dias'],
          ['150 g/dia', '~20 dias', '~50 dias', '~100 dias'],
          ['250 g/dia', '~12 dias', '~30 dias', '~60 dias'],
          ['400 g/dia', '~7 dias', '~19 dias', '~37 dias'],
        ],
      },
      {
        type: 'p',
        text: 'A regra prática: escolha o tamanho de saco que o seu cão consome em até 5 ou 6 semanas. Isso equilibra preço por quilo e frescor.',
      },
      { type: 'h2', text: 'Saco de 1 kg, 10 kg ou 20 kg: quanto dura', id: 'outros-tamanhos' },
      {
        type: 'table',
        caption: 'A mesma conta para outros tamanhos de embalagem (peso do saco ÷ consumo diário)',
        headers: ['Consumo diário', 'Saco 1 kg', 'Saco 10 kg', 'Saco 20 kg'],
        rows: [
          ['80 g/dia', '~12 dias', '~125 dias', '~250 dias'],
          ['150 g/dia', '~7 dias', '~67 dias', '~133 dias'],
          ['250 g/dia', '~4 dias', '~40 dias', '~80 dias'],
          ['400 g/dia', '~2,5 dias', '~25 dias', '~50 dias'],
        ],
      },
      {
        type: 'p',
        text: 'São contas de divisão simples, calculadas com os valores acima. Para o seu caso, use a calculadora com o peso real do saco e o consumo do seu pet. A mesma lógica vale para gatos: troque apenas o consumo diário pelo que o seu gato come.',
      },
      { type: 'h2', text: 'Saco aberto: quanto dura o consumo e quanto dura a ração', id: 'saco-aberto' },
      {
        type: 'p',
        text: 'São duas perguntas diferentes. A primeira é quanto tempo o saco leva para acabar (a conta acima). A segunda é por quanto tempo a ração aberta se mantém boa, e a recomendação que vale é a da embalagem do fabricante. A orientação de armazenamento da FDA (fonte abaixo) recomenda guardar o alimento na embalagem original, para manter à mão o lote e a data de validade.',
      },
      { type: 'h2', text: 'Erros comuns', id: 'erros' },
      {
        type: 'ul',
        items: [
          'Medir por volume ("uma xícara") em vez de peso — a xícara varia com a densidade da ração e a conta fica errada.',
          'Esquecer de somar as duas refeições diárias.',
          'Comprar o saco maior "porque compensa" sem checar se o cão termina antes de perder o frescor.',
          'Não anotar a data de abertura — sem isso, é impossível saber se a ração ainda está boa.',
        ],
      },
      { type: 'h2', text: 'Conclusão', id: 'conclusao' },
      {
        type: 'p',
        text: 'Uma divisão de 10 segundos por compra resolve o problema de ficar sem ração e ainda ajuda a escolher o tamanho de saco que faz sentido para o seu cão. Se quiser ir além e comparar o custo real entre marcas, o próximo passo é calcular o custo por dia.',
      },
      {
        type: 'links',
        title: 'Antes e depois da conta',
        items: [
          { slug: 'quanto-meu-cachorro-deve-comer-por-dia', label: 'Quanto o meu cachorro deve comer por dia?' },
          { slug: 'como-armazenar-racao-depois-de-aberta', label: 'Como armazenar ração depois de aberta' },
        ],
      },
    ],
    tool: 'duracao-saco-racao',
    faq: [
      {
        question: 'Quanto tempo dura 1 kg de ração?',
        answer:
          'Divida 1.000 g pelo consumo diário. Para um consumo de 150 g por dia, 1 kg dura cerca de 7 dias. Para um gato ou um cão pequeno que come 50 g por dia, dura cerca de 20 dias.',
      },
      {
        question: 'Um saco de ração de 15 kg dura quanto tempo?',
        answer:
          'Divida 15.000 g pelo consumo diário. Com 250 g por dia, são cerca de 60 dias; com 400 g por dia, cerca de 37 dias. Veja a tabela do guia ou use a calculadora com o consumo real do seu pet.',
      },
      {
        question: 'A ração aberta dura quanto tempo?',
        answer:
          'Depende do fabricante: siga a orientação da embalagem. A FDA recomenda guardar a ração na embalagem original, para manter à mão o lote e a data de validade.',
      },
      {
        question: 'A ração rende diferente do que a tabela diz?',
        answer:
          'A tabela é uma média. O rendimento real depende do metabolismo do cão, do nível de atividade e de quanto ele recebe de petisco fora da ração. Se a duração real ficar muito diferente do calculado, vale rever a porção com o veterinário — pode ser sinal de que a quantidade não está adequada.',
      },
      {
        question: 'Ração vencida ou velha faz mal?',
        answer:
          'Ração muito além da validade, ou aberta há muito tempo, perde nutrientes, muda de sabor e pode desenvolver fungos e ranço. Antes de causar doença, ela costuma causar recusa. Não vale a pena arriscar: se passou muito da data de abertura, descarte.',
      },
    ],
    sources: [
      {
        label: 'Recomendações de armazenamento de alimentos para animais de estimação',
        publisher: 'FDA — U.S. Food and Drug Administration',
        url: 'https://www.fda.gov/animal-veterinary/animal-health-literacy/proper-storage-pet-food-treats',
      },
      {
        label: 'How long does dry dog food last? (prazo após aberto: "até 6 semanas", orientação do fabricante)',
        publisher: 'Eukanuba (fabricante — citado só para esta especificação)',
        url: 'https://eukanuba.eu/dog/dog-advisor/nutrition/how-long-does-dry-dog-food-last',
      },
    ],
    relatedSlugs: ['quanto-custa-alimentar-cachorro-por-mes', 'como-escolher-racao-ideal-cachorro', 'comparar-racoes-custo-diario'],
    vetContext: true,
  },

  {
    slug: 'quanto-custa-alimentar-cachorro-por-mes',
    title: 'Quanto custa alimentar um cachorro por mês?',
    category: 'alimentacao',
    description:
      'Depende do porte do cão e da ração, mas o cálculo é direto: custo por quilo da ração vezes o consumo diário, vezes 30. A calculadora faz a conta.',
    summary:
      'O custo mensal de ração é o preço por quilo multiplicado pelo consumo diário em quilos, multiplicado por 30. Para um cão médio comendo 250 g por dia de uma ração de R$ 25/kg, dá cerca de R$ 187 por mês só de ração. Petisco, antiparasitário e higiene entram por fora.',
    publishedAt: '2026-08-30',
    updatedAt: '2027-01-02',
    readingTimeMinutes: 6,
    blocks: [
      {
        type: 'p',
        text: 'Antes de adotar, ou quando o orçamento aperta, a pergunta prática é quanto pesa um cão na conta do mês. A parte mais previsível é a ração — e ela dá para calcular com precisão.',
      },
      { type: 'h2', text: 'Só a ração: como calcular', id: 'racao' },
      {
        type: 'ol',
        items: [
          'Custo por quilo da ração = preço do saco ÷ peso do saco em kg.',
          'Custo por dia = custo por quilo × (consumo diário em gramas ÷ 1000).',
          'Custo em 30 dias = custo por dia × 30.',
        ],
      },
      {
        type: 'p',
        text: 'Exemplo: saco de 15 kg por R$ 300 → R$ 20/kg. Cão come 300 g/dia → R$ 20 × 0,3 = R$ 6/dia → R$ 180 em 30 dias.',
      },
      { type: 'tool', tool: 'custo-mensal-racao' },
      { type: 'h2', text: 'Faixas de referência (só ração)', id: 'faixas' },
      {
        type: 'table',
        caption: 'Estimativa mensal de ração por porte, variando a categoria da ração',
        headers: ['Porte do cão', 'Consumo diário aproximado', 'Ração econômica', 'Ração intermediária', 'Ração premium'],
        rows: [
          ['Pequeno (até 10 kg)', '80–150 g', 'R$ 40–80', 'R$ 90–150', 'R$ 150–260'],
          ['Médio (10–25 kg)', '150–300 g', 'R$ 80–150', 'R$ 150–280', 'R$ 280–480'],
          ['Grande (25–45 kg)', '300–500 g', 'R$ 150–260', 'R$ 280–450', 'R$ 450–800'],
        ],
      },
      {
        type: 'callout',
        tone: 'info',
        text: 'Os valores acima são ordens de grandeza para orientar o planejamento, não uma tabela de preços — variam por região, marca, promoção e pelo consumo real do cão.',
      },
      { type: 'h2', text: 'O que entra por fora da ração', id: 'por-fora' },
      {
        type: 'ul',
        items: [
          'Antiparasitário (pulgas, carrapatos, vermífugo): costuma ser mensal ou a cada poucos meses, e some no cálculo se você só pensa em ração.',
          'Petiscos e ossos: fáceis de subestimar. Se usados no adestramento ou "porque ele pede", podem pesar no gasto de alimentação e são fáceis de subestimar.',
          'Higiene: tapete higiênico, sacos para passeio, shampoo, banho.',
          'Vacinas anuais e consulta de rotina: gasto anual que, dividido por 12, entra no mês.',
          'Imprevistos de saúde: não dá para prever, mas dá para reservar um valor todo mês.',
        ],
      },
      { type: 'h2', text: 'Como reduzir sem prejudicar o cão', id: 'reduzir' },
      {
        type: 'ul',
        items: [
          'Compare pelo custo por dia, não pelo preço do saco — às vezes a ração "mais cara" sai mais barata no uso.',
          'Compre o tamanho de saco que o cão consome em 4 a 6 semanas: preço por quilo melhor sem desperdício por perda de frescor.',
          'Meça a porção com balança. "No olho" quase sempre é para mais, e ração jogada fora é dinheiro jogado fora.',
          'Reduza petisco industrializado — pedacinhos de cenoura ou da própria ração funcionam no adestramento e custam quase nada.',
          'Aproveite recompra programada e comparadores de preço em vez de comprar sempre na primeira loja.',
        ],
      },
      {
        type: 'checklist',
        title: 'Para montar o orçamento mensal do cão',
        items: [
          'Calculei o custo mensal só da ração com a calculadora acima?',
          'Somei antiparasitário (dividido pelo intervalo de uso)?',
          'Incluí petisco, higiene e sacos de passeio?',
          'Dividi por 12 as vacinas anuais e a consulta de rotina?',
          'Reservei um valor fixo para imprevisto de saúde?',
        ],
      },
      { type: 'h2', text: 'Conclusão', id: 'conclusao' },
      {
        type: 'p',
        text: 'A ração é a despesa mais fácil de prever e a mais fácil de otimizar sem prejudicar o cão. O erro clássico é olhar só o preço do pacote: quem compara pelo custo por dia costuma gastar menos comprando uma ração igual ou melhor.',
      },
      {
        type: 'links',
        title: 'Para acertar o número de gramas',
        items: [
          { slug: 'quanto-meu-cachorro-deve-comer-por-dia', label: 'Quanto o meu cachorro deve comer por dia?' },
        ],
      },
    ],
    tool: 'custo-mensal-racao',
    faq: [
      {
        question: 'Ração mais barata prejudica a saúde do cão?',
        answer:
          'Não necessariamente. Toda ração vendida legalmente atende requisitos mínimos. Rações mais baratas costumam ser menos concentradas, então o cão precisa comer mais gramas por dia — o que reduz a diferença de custo real. O que prejudica de verdade é ficar trocando de ração ou dar porção errada, não a categoria em si. Cães com condição de saúde específica são a exceção: aí a escolha é orientada pelo veterinário.',
      },
      {
        question: 'Comida caseira sai mais barato?',
        answer:
          'Comida caseira feita para dar certo (balanceada por um veterinário nutrólogo, com suplementação) raramente sai mais barata que ração, e comida caseira feita "no improviso" costuma ser desbalanceada. Não é uma decisão de economia.',
      },
    ],
    sources: [
      {
        label: 'Guias de nutrição para cães e gatos',
        publisher: 'WSAVA (World Small Animal Veterinary Association)',
        url: 'https://wsava.org/committees/global-nutrition-committee/',
      },
    ],
    relatedSlugs: ['quanto-tempo-dura-saco-de-racao', 'comparar-racoes-custo-diario', 'economizar-produtos-pet-sem-so-menor-preco'],
    vetContext: true,
    searchTerms: ['custo', 'gasto mensal', 'orçamento', 'quanto gasta', 'preço ração', 'economia'],
  },

  {
    slug: 'quanto-meu-cachorro-deve-comer-por-dia',
    title: 'Quanto o meu cachorro deve comer por dia?',
    category: 'alimentacao',
    description:
      'A quantidade certa vem da tabela da embalagem pelo peso do cão, ajustada pela condição corporal e pelo nível de atividade — não do apetite dele nem do "olho".',
    summary:
      'O ponto de partida é a tabela de porção da própria ração, na linha do peso ideal do cão, somando todas as refeições do dia. A partir daí, ajusta-se para cima ou para baixo conforme o cão está magro, no peso ou acima — reavaliando a cada duas ou três semanas. Petisco entra na conta.',
    publishedAt: '2026-09-04',
    updatedAt: '2026-11-20',
    readingTimeMinutes: 6,
    blocks: [
      {
        type: 'p',
        text: 'Essa é a pergunta que mais gera erro na alimentação de cães — quase sempre para mais. Medir "no olho" com um copo, seguir o apetite do cão ou repetir a quantidade que o tutor anterior dava são as três formas mais comuns de errar. A conta certa é simples e você refaz a cada troca de ração.',
      },
      { type: 'h2', text: 'A resposta rápida', id: 'resposta-rapida' },
      {
        type: 'p',
        text: 'Comece pela tabela de porção impressa na embalagem da ração, na linha correspondente ao peso do cão. Essa tabela já considera a densidade calórica daquela ração específica — por isso rações diferentes indicam gramagens diferentes para o mesmo cão. Some as porções de todas as refeições do dia: o número da tabela é o total diário, não o de cada refeição.',
      },
      {
        type: 'callout',
        tone: 'tip',
        text: 'Use o peso IDEAL do cão na tabela, não o peso atual, se ele está acima do peso. Alimentar um cão gordo pela linha do peso que ele tem hoje mantém o excesso.',
      },
      { type: 'h2', text: 'Por que a tabela é só o ponto de partida', id: 'tabela-ponto-de-partida' },
      {
        type: 'p',
        text: 'A tabela é calculada para um cão adulto, castrado ou não conforme a marca, com atividade média. O seu cão pode gastar bem mais ou bem menos que essa média:',
      },
      {
        type: 'ul',
        items: [
          'Cão muito ativo (corre solto todo dia, faz esporte canino, trabalha): pode precisar de 20% a 40% a mais.',
          'Cão de apartamento com passeios curtos, cão idoso, cão castrado com tendência a engordar: costuma precisar de menos do que a tabela indica; o veterinário define quanto.',
          'Filhote em crescimento: usa tabela própria de filhote, que muda conforme ele ganha peso — reajuste mensal.',
          'Fêmea gestante ou lactante: a necessidade sobe muito e é orientada pelo veterinário.',
        ],
      },
      { type: 'h2', text: 'O ajuste que realmente define a porção: condição corporal', id: 'condicao-corporal' },
      {
        type: 'p',
        text: 'A balança sozinha não diz se o cão está no peso — um labrador de 30 kg pode estar magro ou obeso. O que define é o escore de condição corporal, uma avaliação de tato e visão que qualquer tutor aprende a fazer:',
      },
      {
        type: 'ul',
        items: [
          'Costelas: você deve senti-las com uma leve pressão da mão, como sente os ossos das costas da própria mão. Se precisa apertar para achar, o cão está acima do peso.',
          'Cintura: visto de cima, o cão deve ter uma "cinturinha" atrás das costelas. Visto de lado, o abdômen deve subir da caixa torácica para a virilha.',
          'Sem cintura e abdômen reto ou caído: sobrepeso. Costelas, vértebras e ossos do quadril muito aparentes: abaixo do peso.',
        ],
      },
      {
        type: 'callout',
        tone: 'vet',
        text: 'Ganho ou perda de peso rápidos, ou um cão que come bem e continua magro, pedem avaliação veterinária — pode não ser só questão de porção.',
      },
      { type: 'h2', text: 'Como ajustar na prática', id: 'como-ajustar' },
      {
        type: 'ol',
        items: [
          'Comece pela porção da tabela (peso ideal), dividida nas refeições do dia.',
          'Pese a porção numa balança de cozinha por uma semana — depois você já sabe o volume de olho, mas a calibragem inicial precisa ser por peso.',
          'Reavalie a condição corporal a cada 2 a 3 semanas. Se o cão está engordando, reduza cerca de 10%. Se está emagrecendo sem querer, aumente 10%.',
          'Repita até estabilizar no peso ideal. A partir daí, a porção é aquela — só muda se a atividade ou a fase de vida mudar.',
        ],
      },
      {
        type: 'p',
        text: 'Depois de acertar a porção, a mesma medida serve para calcular quanto tempo o saco dura e quanto custa alimentar o cão por mês. As duas calculadoras do PETMOL usam exatamente esse número de gramas por dia.',
      },
      {
        type: 'links',
        title: 'Faça as contas com a porção certa',
        items: [
          { slug: 'quanto-tempo-dura-saco-de-racao', label: 'Quanto tempo dura um saco de ração (calculadora)' },
          { slug: 'quanto-custa-alimentar-cachorro-por-mes', label: 'Quanto custa alimentar um cão por mês (calculadora)' },
          { slug: 'quanto-de-racao-dar-para-gato', label: 'E para gatos? Quanto de ração dar para gato por dia' },
        ],
      },
      { type: 'h2', text: 'Filhote: a porção muda conforme ele cresce', id: 'filhote' },
      {
        type: 'p',
        text: 'Filhote não segue a tabela de cão adulto: use a ração indicada para a fase de crescimento e a tabela de porção da embalagem dessa ração (a idade e o peso a considerar são os que o fabricante indica). A porção muda conforme o filhote cresce, então volte à tabela a cada fase e converse com o veterinário.',
      },
      {
        type: 'ul',
        items: [
          'Use a tabela da ração de filhote, conforme a indicação do fabricante, e some todas as refeições do dia.',
          'A divisão em refeições segue a embalagem ou a orientação do veterinário (a pergunta frequente abaixo traz a divisão já citada neste guia).',
          'Pese o filhote com regularidade e leve o peso às consultas.',
          'A troca da ração de filhote para a de adulto deve ser combinada com o veterinário.',
        ],
      },
      {
        type: 'callout',
        tone: 'vet',
        text: 'A embalagem é só o ponto de partida: a necessidade de energia varia de um cão para outro, e a avaliação nutricional da WSAVA trata a tabela da embalagem como referência inicial. Depende do veterinário: o plano de crescimento do filhote, a escolha da ração e o momento da troca.',
      },
      { type: 'h2', text: 'Por peso: use a linha certa da tabela da sua ração', id: 'por-porte' },
      {
        type: 'p',
        text: 'Cada ração tem a sua própria tabela. Por isso, procure sempre a linha do peso do seu cão (ou do peso ideal, se ele estiver acima do peso) na embalagem da ração que você usa, em vez de usar a porção de outra marca ou de outro cão.',
      },
      {
        type: 'table',
        caption: 'Como usar a tabela da embalagem, passo a passo',
        headers: ['Se o seu cão...', 'O que fazer'],
        rows: [
          ['Pesa 25 kg e está no peso ideal', 'Procure a linha de 25 kg na tabela da ração e some as refeições do dia.'],
          ['Pesa 25 kg, mas deveria pesar 20 kg', 'Use a linha de 20 kg (o peso ideal) e reavalie a condição corporal a cada 2 ou 3 semanas.'],
          ['Está entre duas linhas da tabela (por exemplo, 22 kg)', 'Comece pela linha mais próxima, pese a porção e ajuste pela condição corporal.'],
          ['Come ração e também recebe petisco ou comida caseira', 'Desconte o petisco da ração do dia; sem isso, a porção real passa do planejado.'],
        ],
      },
      { type: 'h2', text: 'Petisco conta — e conta muito', id: 'petisco' },
      {
        type: 'p',
        text: 'A regra prática da nutrição veterinária é que petiscos e "agrados" não devem passar de 10% das calorias do dia. Na prática, um punhado de biscoitos, pedaços de queijo e sobras somam rápido e desregulam a porção sem o tutor perceber. Se você usa petisco no adestramento, tire esse volume da ração do dia — ou use a própria ração e pedacinhos de cenoura ou maçã como recompensa.',
      },
      { type: 'h2', text: 'Erros comuns', id: 'erros' },
      {
        type: 'ul',
        items: [
          'Medir com copo ou "colher de sopa" em vez de pesar — o mesmo copo cabe pesos diferentes conforme o formato do croquete.',
          'Seguir a porção da ração antiga ao trocar de marca.',
          'Deixar comida à vontade o dia todo — dificulta perceber queda de apetite, que é sinal precoce de doença.',
          'Não descontar o petisco da ração.',
          'Alimentar pelo peso atual de um cão que precisa emagrecer.',
        ],
      },
      {
        type: 'checklist',
        title: 'Para acertar a porção',
        items: [
          'Peguei a porção na tabela da ração atual, pelo peso ideal?',
          'Somei todas as refeições do dia?',
          'Pesei a porção numa balança pela primeira semana?',
          'Sei avaliar as costelas e a cintura do meu cão?',
          'Vou reavaliar a condição corporal a cada 2 ou 3 semanas?',
          'Estou descontando o petisco da ração?',
        ],
      },
      { type: 'h2', text: 'Conclusão', id: 'conclusao' },
      {
        type: 'p',
        text: 'A porção certa é a tabela da ração como ponto de partida e a condição corporal como ajuste fino, reavaliada a cada poucas semanas até o cão estabilizar no peso ideal. Depois disso, a alimentação vira rotina — e o resto das contas (duração do saco, custo mensal) sai desse mesmo número.',
      },
    ],
    faq: [
      {
        question: 'Meu cão parece sempre com fome. Estou dando pouco?',
        answer:
          'Muitos cães, principalmente raças como labrador e beagle, pedem comida por comportamento, não por fome real. Se a condição corporal está boa (costelas palpáveis, cintura visível) e o peso é estável, a porção está certa mesmo que o cão peça mais. Ajuda dividir em mais refeições, usar comedouro lento e oferecer enriquecimento. Se o apetite aumentou de repente junto com perda de peso ou muita sede, aí é caso para o veterinário.',
      },
      {
        question: 'Quantas refeições por dia?',
        answer:
          'Para a maioria dos cães adultos, duas refeições por dia. Filhotes precisam de três a quatro. Cães de raças grandes e de peito profundo se beneficiam de duas ou mais refeições menores em vez de uma única grande. O total diário é o mesmo — muda só a divisão.',
      },
      {
        question: 'Quanto de ração dar para cachorro filhote?',
        answer:
          'Use a tabela da ração de filhote, na linha da idade e do porte esperado, e divida o total do dia em mais refeições pequenas (em geral três a quatro). A porção sobe conforme ele cresce, então revise com frequência e combine o plano de crescimento com o veterinário.',
      },
      {
        question: 'Quantas gramas por dia para um cachorro de 25 kg?',
        answer:
          'Não existe um número único: depende da ração (cada marca tem densidade calórica diferente), da atividade do cão e se ele está no peso ideal. Procure a linha de 25 kg na tabela da sua embalagem, pese a porção e ajuste pela condição corporal.',
      },
      {
        question: 'Posso medir a ração com copo ou xícara?',
        answer:
          'Evite. O mesmo copo comporta pesos diferentes conforme o formato do croquete. Pese a porção numa balança de cozinha por pelo menos uma semana para calibrar e, depois, use sempre a mesma medida.',
      },
      {
        question: 'Posso confiar na tabela da embalagem?',
        answer:
          'Como ponto de partida, sim: ela é calculada para a densidade calórica daquela ração. Mas é uma média populacional. O ajuste pela condição corporal do seu cão é o que torna a porção correta para ele.',
      },
    ],
    sources: [
      {
        label: 'Guias de nutrição e ferramentas de condição corporal',
        publisher: 'WSAVA (World Small Animal Veterinary Association)',
        url: 'https://wsava.org/committees/global-nutrition-committee/',
      },
      {
        label: 'Body Condition Score para cães',
        publisher: 'WSAVA Global Nutrition Committee',
        url: 'https://wsava.org/global-guidelines/global-nutrition-guidelines/',
      },
      {
        label: 'WSAVA Nutritional Assessment Guidelines (necessidades de energia variam entre indivíduos)',
        publisher: 'WSAVA, Journal of Feline Medicine and Surgery (acesso aberto)',
        url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11107980/',
      },
    ],
    relatedSlugs: ['como-escolher-racao-ideal-cachorro', 'quanto-tempo-dura-saco-de-racao', 'quanto-custa-alimentar-cachorro-por-mes'],
    vetContext: true,
    searchTerms: ['filhote', '25 kg', 'quantas gramas', 'porção', 'quantidade', 'gramas por dia', 'quanto comer', 'condição corporal', 'peso ideal', 'obesidade'],
  },

  {
    slug: 'como-armazenar-racao-depois-de-aberta',
    title: 'Como armazenar ração depois de aberta',
    category: 'alimentacao',
    description:
      'Ração perde qualidade com ar, luz, calor e umidade. Mantenha no saco original, em recipiente fechado e em local fresco, e consuma em 4 a 6 semanas.',
    summary:
      'A gordura da ração oxida (rança) quando exposta ao ar, à luz e ao calor, e a umidade favorece fungos. O jeito certo é deixar a ração no saco original, fechar bem o saco, guardá-lo dentro de um pote ou balde com tampa, num lugar fresco e seco, e terminar em 4 a 6 semanas. Isso também orienta que tamanho de saco comprar.',
    publishedAt: '2026-09-04',
    updatedAt: '2026-09-04',
    readingTimeMinutes: 5,
    blocks: [
      {
        type: 'p',
        text: 'Ração é um alimento gorduroso e, depois de aberto o saco, começa a se degradar. Não de um dia para o outro — mas em semanas o cheiro muda, as vitaminas se perdem e o cão pode passar a recusar. Guardar direito custa quase nada e faz o saco render com qualidade até o fim.',
      },
      { type: 'h2', text: 'O que estraga a ração', id: 'o-que-estraga' },
      {
        type: 'ul',
        items: [
          'Ar: o oxigênio oxida a gordura (rancidez). É o principal fator — por isso o saco precisa ficar bem fechado entre as refeições.',
          'Calor: acelera a oxidação. Ração perto do fogão, em cima da geladeira ou numa lavanderia quente estraga mais rápido.',
          'Luz: a luz também degrada gorduras e vitaminas. Recipiente opaco é melhor que transparente.',
          'Umidade: favorece mofo e a proliferação de ácaros e fungos. Cozinha e área de serviço úmidas são lugares ruins.',
        ],
      },
      { type: 'h2', text: 'O jeito certo de guardar', id: 'jeito-certo' },
      {
        type: 'ol',
        items: [
          'Mantenha a ração no saco original. A embalagem do fabricante tem barreira contra gordura e luz, e traz o lote e a validade — informação que você precisa se houver recall ou problema.',
          'Feche o saco a cada uso: enrole a parte de cima e prenda com um clipe grande, ou use um saco com zip se ele tiver.',
          'Coloque o saco fechado dentro de um recipiente com tampa (pote hermético grande ou balde com tampa de pressão). O recipiente protege de umidade, luz e pragas; o saco por dentro protege do contato com o plástico e guarda os dados do lote.',
          'Guarde num lugar fresco, seco e ao abrigo da luz — um armário longe do fogão, não a lavanderia quente nem a garagem.',
          'Não transfira a ração direto para o pote sem o saco: a gordura gruda nas paredes, rança e contamina a próxima leva. Se fizer isso, lave e seque o pote muito bem a cada saco novo.',
        ],
      },
      {
        type: 'callout',
        tone: 'info',
        text: 'Ração seca não vai à geladeira (a umidade da condensação favorece mofo). Ração úmida (lata ou sachê) aberta, sim: tampe e use em 2 a 3 dias.',
      },
      { type: 'h2', text: 'Quanto tempo depois de aberta', id: 'prazo' },
      {
        type: 'p',
        text: 'Uma orientação comum de fabricantes é consumir a ração seca em até cerca de 4 a 6 semanas depois de aberto o saco, guardada corretamente (o prazo certo é o que consta na embalagem da sua ração). Depois disso, mesmo sem estar "vencida" pela data impressa, ela já perdeu parte das vitaminas e do sabor. Anote a data de abertura no próprio saco com caneta — é a forma mais simples de não perder a conta.',
      },
      {
        type: 'links',
        title: 'Isso muda que saco comprar',
        items: [
          { slug: 'quanto-tempo-dura-saco-de-racao', label: 'Quanto tempo dura um saco de ração (calculadora)' },
          { slug: 'como-escolher-racao-ideal-cachorro', label: 'Como escolher a ração ideal para o seu cachorro' },
        ],
      },
      { type: 'h2', text: 'Como isso define o tamanho do saco', id: 'tamanho-do-saco' },
      {
        type: 'p',
        text: 'Se a ração deve ser consumida em 4 a 6 semanas, o tamanho de saco certo é o que o seu cão come nesse período. Um cão pequeno que come 80 g por dia leva mais de 90 dias para terminar um saco de 7,5 kg — dois terços dele vão ser consumidos já sem frescor. Nesse caso, o saco de 3 kg, mesmo com preço por quilo maior, entrega melhor. Cães grandes normalmente conseguem aproveitar sacos grandes dentro do prazo.',
      },
      {
        type: 'table',
        caption: 'Quanto o cão precisa comer por dia para terminar o saco em ~5 semanas (35 dias)',
        headers: ['Tamanho do saco', 'Consumo mínimo p/ render bem'],
        rows: [
          ['3 kg', '~85 g/dia'],
          ['7,5 kg', '~215 g/dia'],
          ['15 kg', '~430 g/dia'],
        ],
      },
      { type: 'h2', text: 'Erros comuns', id: 'erros' },
      {
        type: 'ul',
        items: [
          'Despejar a ração no pote e jogar o saco fora — perde o lote/validade e a gordura velha contamina a próxima leva.',
          'Deixar o saco aberto, só dobrado, sem fechar de verdade.',
          'Guardar perto do fogão, em cima da geladeira ou na garagem quente.',
          'Comprar o saco maior "porque compensa" sem checar se o cão termina em 4 a 6 semanas.',
          'Não anotar a data de abertura.',
        ],
      },
      {
        type: 'checklist',
        title: 'Armazenamento correto',
        items: [
          'A ração está no saco original, bem fechado?',
          'O saco está dentro de um recipiente com tampa?',
          'O local é fresco, seco e sem luz direta — longe do fogão?',
          'Anotei a data de abertura no saco?',
          'O tamanho do saco é compatível com terminar em 4 a 6 semanas?',
        ],
      },
      { type: 'h2', text: 'Conclusão', id: 'conclusao' },
      {
        type: 'p',
        text: 'Saco original bem fechado, dentro de um pote com tampa, em local fresco e escuro, consumido em 4 a 6 semanas. É simples, preserva o valor nutricional que você pagou e ainda ajuda a decidir que tamanho de embalagem comprar da próxima vez.',
      },
    ],
    faq: [
      {
        question: 'Posso congelar ração para durar mais?',
        answer:
          'Dá para congelar ração seca em porções bem fechadas por alguns meses, mas na prática raramente vale a pena: ocupa espaço no freezer e, ao descongelar, a condensação traz umidade. Para a maioria das casas, comprar o tamanho de saco certo resolve melhor.',
      },
      {
        question: 'A ração está com um cheiro diferente. Posso dar?',
        answer:
          'Cheiro de tinta, de óleo velho ou azedo indica rancidez — descarte. Ração rançosa não costuma causar intoxicação grave, mas o cão tende a recusar e, se comer, pode ter desconforto digestivo. Mofo visível ou presença de insetos é descarte imediato.',
      },
      {
        question: 'Recipiente de plástico ou de metal?',
        answer:
          'Os dois funcionam se forem opacos, com tampa que veda bem e higienizados entre um saco e outro. O mais importante é manter a ração no saco original dentro do recipiente, em vez de despejar solta.',
      },
    ],
    sources: [
      {
        label: 'Armazenamento seguro de alimentos e petiscos para animais',
        publisher: 'FDA — U.S. Food and Drug Administration',
        url: 'https://www.fda.gov/animal-veterinary/animal-health-literacy/proper-storage-pet-food-treats',
      },
    ],
    relatedSlugs: ['quanto-tempo-dura-saco-de-racao', 'como-escolher-racao-ideal-cachorro', 'economizar-produtos-pet-sem-so-menor-preco'],
    vetContext: true,
    searchTerms: ['armazenar', 'guardar ração', 'pote', 'conservar', 'rançar', 'estragar', 'validade', 'recipiente'],
  },
];
