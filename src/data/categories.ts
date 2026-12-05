import type { CategoryId, FeatureCardConfig } from '../types/luc';

export const FEATURE_CARDS: FeatureCardConfig[] = [
  {
    id: 'math',
    title: 'Matemática',
    description: 'Resolve problemas e explica passos',
    badgeLabel: 'Cálculo e Álgebra',
    accentType: 'turquoise',
    starterPrompts: [
      'Resolve passo a passo a equação 2x² - 5x - 3 = 0.',
      'Explica como calcular a derivada de f(x) = x³ · ln(x).',
    ],
  },
  {
    id: 'physics',
    title: 'Física',
    description: 'Explica conceitos e fórmulas',
    badgeLabel: 'Leis e Fórmulas',
    accentType: 'violet',
    starterPrompts: [
      'Explica as três Leis de Newton com exemplos do dia a dia.',
      'Um carro acelera de 0 a 100 km/h em 8s. Qual é a aceleração média?',
    ],
  },
  {
    id: 'chemistry',
    title: 'Química',
    description: 'Reações, tabelas periódicas e mais',
    badgeLabel: 'Reações e Elementos',
    accentType: 'turquoise',
    starterPrompts: [
      'Balanceia a reação de combustão completa do propano (C₃H₈).',
      'Como funcionam as ligações iónicas e covalentes na tabela periódica?',
    ],
  },
  {
    id: 'programming',
    title: 'Programação',
    description: 'Ajuda com código e tecnologia',
    badgeLabel: 'Código e Depuração',
    accentType: 'violet',
    starterPrompts: [
      'Cria uma função em TypeScript para validar emails com testes.',
      'Explica a diferença entre programação assíncrona com async/await e Promises.',
    ],
  },
  {
    id: 'writing',
    title: 'Escrever textos',
    description: 'Histórias, redações e conteúdos',
    badgeLabel: 'Redação Criativa',
    accentType: 'violet',
    starterPrompts: [
      'Escreve uma introdução envolvente para uma redação sobre tecnologia e educação.',
      'Cria o primeiro capítulo de uma história curta de ficção científica em Luanda.',
    ],
  },
  {
    id: 'business',
    title: 'Ideias de negócio',
    description: 'Brainstorming e estratégias',
    badgeLabel: 'Estratégia e Crescimento',
    accentType: 'turquoise',
    starterPrompts: [
      'Sugere 5 ideias de negócios digitais de baixo investimento para começar hoje.',
      'Como validar um produto mínimo viável (MVP) antes de gastar capital?',
    ],
  },
  {
    id: 'ebooks',
    title: 'Ebooks',
    description: 'Estrutura e conteúdo para ebooks',
    badgeLabel: 'Livros Digitais',
    accentType: 'violet',
    starterPrompts: [
      'Cria o índice completo de um ebook de 7 capítulos sobre produtividade.',
      'Ajuda-me a escrever a introdução e o primeiro capítulo do meu ebook.',
    ],
  },
  {
    id: 'studies',
    title: 'Estudos gerais',
    description: 'Apoio em qualquer disciplina',
    badgeLabel: 'Apoio Escolar',
    accentType: 'turquoise',
    starterPrompts: [
      'Cria um plano de estudos semanal eficaz para exames.',
      'Resume as principais causas e consequências da Revolução Industrial.',
    ],
  },
];

export const STUDY_FOCUS_SUGGESTIONS: Record<
  Exclude<CategoryId, 'general'>,
  string[]
> = {
  math: ['Álgebra e Equações', 'Geometria', 'Funções e Cálculo', 'Estatística e Probabilidade'],
  physics: ['Mecânica e Leis de Newton', 'Eletricidade e Magnetismo', 'Termodinâmica', 'Óptica e Ondas'],
  chemistry: ['Tabela Periódica', 'Ligações Químicas', 'Estequiometria', 'Química Orgânica'],
  programming: ['Lógica de Programação', 'Python', 'JavaScript e Web', 'Estruturas de Dados'],
  writing: ['Redação Dissertativa', 'Escrita Criativa e Contos', 'Gramática e Estilo', 'Copywriting'],
  business: ['Validação de Ideias (MVP)', 'Modelo de Negócio', 'Marketing e Vendas', 'Finanças para Empreendedores'],
  ebooks: ['Ebook Educativo', 'Guia Prático Passo a Passo', 'Livro de Ficção / História', 'Publicação e Estrutura'],
  studies: ['Biologia', 'História', 'Economia', 'Inglês', 'Geografia', 'Técnicas de Estudo'],
};

export function getCategoryMeta(categoryId: CategoryId): {
  title: string;
  description: string;
  starterPrompts: string[];
} {
  if (categoryId === 'general') {
    return {
      title: 'Conversa Geral',
      description: 'Assistente completo para qualquer pergunta ou tarefa',
      starterPrompts: [
        'Ajuda-me a organizar as minhas tarefas da semana.',
        'Explica como funciona a inteligência artificial de forma simples.',
      ],
    };
  }
  const found = FEATURE_CARDS.find((item) => item.id === categoryId);
  return (
    found ?? {
      title: 'Conversa Geral',
      description: 'Assistente completo para qualquer pergunta ou tarefa',
      starterPrompts: [],
    }
  );
}

