import type { PreferredLanguage } from '../types/luc';

export interface UiStrings {
  newConversation: string;
  studiesNav: string;
  libraryNav: string;
  imagesNav: string;
  videosNav: string;
  conversations: string;
  groupToday: string;
  groupLast7Days: string;
  groupOlder: string;
  emptyConversations: string;
  settings: string;
  profile: string;
  signOut: string;
  creatorFooter: string;
  greetingTitle: (firstName: string) => string;
  greetingSubtitle: string;
  quickAccessLabel: string;
  suggestionsLabel: string;
  composerPlaceholder: string;
  composerImagePlaceholder: string;
  composerVideoPlaceholder: string;
  composerAttachPlaceholder: string;
  sendMessage: string;
  stopGeneration: string;
  thinking: string;
  generatingVisual: string;
  generatingVideo: string;
  loadMoreConversations: string;
  loadOlderMessages: string;
  loadingOlderMessages: string;
  noMoreMessages: string;
  studyOrientation: string;
  voiceMode: string;
  createImage: string;
  createVideo: string;
  toolsLabel: string;
}

const STRINGS: Record<PreferredLanguage, UiStrings> = {
  pt: {
    newConversation: 'Nova conversa',
    studiesNav: 'Estudos',
    libraryNav: 'Biblioteca',
    imagesNav: 'Imagens',
    videosNav: 'Vídeos',
    conversations: 'HISTÓRICO DE CONVERSAS',
    groupToday: 'Hoje',
    groupLast7Days: 'Últimos 7 dias',
    groupOlder: 'Anteriores',
    emptyConversations:
      'Ainda não tens conversas guardadas. Escreve uma mensagem para começar.',
    settings: 'Definições',
    profile: 'Perfil e conta',
    signOut: 'Sair',
    creatorFooter: 'LUC AI · Criado por Lucas Lunguenda',
    greetingTitle: () => 'Olá! Como posso ajudar-te hoje?',
    greetingSubtitle:
      'Explora áreas de estudo, gera imagens e vídeos com IA ou escreve qualquer pergunta em baixo.',
    quickAccessLabel: 'Acesso rápido',
    suggestionsLabel: 'Sugestões para começar',
    composerPlaceholder: 'Responder ao LUC AI',
    composerImagePlaceholder: 'Descreve a imagem ou diagrama que queres gerar...',
    composerVideoPlaceholder: 'Descreve o vídeo e o movimento que queres criar...',
    composerAttachPlaceholder: 'Escreve uma pergunta sobre os anexos ou envia já...',
    sendMessage: 'Enviar mensagem',
    stopGeneration: 'Interromper resposta',
    thinking: 'LUC AI está a responder',
    generatingVisual: 'A gerar imagem e diagrama educativo',
    generatingVideo: 'A gerar vídeo com IA...',
    loadMoreConversations: 'Carregar mais conversas',
    loadOlderMessages: 'Carregar mensagens anteriores',
    loadingOlderMessages: 'A carregar mensagens anteriores...',
    noMoreMessages: 'Início da conversa',
    studyOrientation: 'Orientação de estudos',
    voiceMode: 'Modo de voz',
    createImage: 'Criar imagem IA',
    createVideo: 'Criar vídeo IA',
    toolsLabel: 'Ferramentas',
  },
  en: {
    newConversation: 'New chat',
    studiesNav: 'Studies',
    libraryNav: 'Library',
    imagesNav: 'Images',
    videosNav: 'Videos',
    conversations: 'CHAT HISTORY',
    groupToday: 'Today',
    groupLast7Days: 'Last 7 days',
    groupOlder: 'Earlier',
    emptyConversations:
      'You have no saved conversations yet. Type a message to start.',
    settings: 'Settings',
    profile: 'Profile & account',
    signOut: 'Sign out',
    creatorFooter: 'LUC AI · Created by Lucas Lunguenda',
    greetingTitle: () => 'Hello! How can I help you today?',
    greetingSubtitle:
      'Explore study subjects, generate AI images and videos, or ask anything below.',
    quickAccessLabel: 'Quick access',
    suggestionsLabel: 'Suggestions to get started',
    composerPlaceholder: 'Message LUC AI',
    composerImagePlaceholder: 'Describe the image or diagram you want to create...',
    composerVideoPlaceholder: 'Describe the video scene and motion you want to create...',
    composerAttachPlaceholder: 'Ask a question about your attachments or send now...',
    sendMessage: 'Send message',
    stopGeneration: 'Stop response',
    thinking: 'LUC AI is responding',
    generatingVisual: 'Generating educational image and diagram',
    generatingVideo: 'Generating AI video...',
    loadMoreConversations: 'Load more chats',
    loadOlderMessages: 'Load earlier messages',
    loadingOlderMessages: 'Loading earlier messages...',
    noMoreMessages: 'Start of conversation',
    studyOrientation: 'Study guide',
    voiceMode: 'Voice mode',
    createImage: 'Create AI image',
    createVideo: 'Create AI video',
    toolsLabel: 'Tools',
  },
  es: {
    newConversation: 'Nueva conversación',
    studiesNav: 'Estudios',
    libraryNav: 'Biblioteca',
    imagesNav: 'Imágenes',
    videosNav: 'Vídeos',
    conversations: 'HISTORIAL',
    groupToday: 'Hoy',
    groupLast7Days: 'Últimos 7 días',
    groupOlder: 'Anteriores',
    emptyConversations:
      'Aún no tienes conversaciones guardadas. Escribe un mensaje para empezar.',
    settings: 'Configuración',
    profile: 'Perfil y cuenta',
    signOut: 'Salir',
    creatorFooter: 'LUC AI · Creado por Lucas Lunguenda',
    greetingTitle: () => '¡Hola! ¿Cómo puedo ayudarte hoy?',
    greetingSubtitle:
      'Explora áreas de estudio, genera imágenes y vídeos con IA o escribe cualquier pregunta abajo.',
    quickAccessLabel: 'Acceso rápido',
    suggestionsLabel: 'Sugerencias para empezar',
    composerPlaceholder: 'Responder a LUC AI',
    composerImagePlaceholder: 'Describe la imagen o diagrama que quieres crear...',
    composerVideoPlaceholder: 'Describe el vídeo y el movimiento que quieres crear...',
    composerAttachPlaceholder: 'Escribe una pregunta sobre tus archivos adjuntos...',
    sendMessage: 'Enviar mensaje',
    stopGeneration: 'Detener respuesta',
    thinking: 'LUC AI está respondiendo',
    generatingVisual: 'Generando imagen y diagrama educativo',
    generatingVideo: 'Generando vídeo con IA...',
    loadMoreConversations: 'Cargar más conversaciones',
    loadOlderMessages: 'Cargar mensajes anteriores',
    loadingOlderMessages: 'Cargando mensajes anteriores...',
    noMoreMessages: 'Inicio de la conversación',
    studyOrientation: 'Guía de estudio',
    voiceMode: 'Modo de voz',
    createImage: 'Crear imagen IA',
    createVideo: 'Crear vídeo IA',
    toolsLabel: 'Herramientas',
  },
  fr: {
    newConversation: 'Nouvelle discussion',
    studiesNav: 'Études',
    libraryNav: 'Bibliothèque',
    imagesNav: 'Images',
    videosNav: 'Vidéos',
    conversations: 'HISTORIQUE',
    groupToday: "Aujourd'hui",
    groupLast7Days: '7 derniers jours',
    groupOlder: 'Plus anciennes',
    emptyConversations:
      "Vous n'avez pas encore de discussions enregistrées. Écrivez un message pour commencer.",
    settings: 'Paramètres',
    profile: 'Profil et compte',
    signOut: 'Déconnexion',
    creatorFooter: 'LUC AI · Créé par Lucas Lunguenda',
    greetingTitle: () => 'Bonjour ! Comment puis-je vous aider ?',
    greetingSubtitle:
      'Explorez des domaines d’étude, générez des images et vidéos IA ou posez votre question ci-dessous.',
    quickAccessLabel: 'Accès rapide',
    suggestionsLabel: 'Suggestions pour commencer',
    composerPlaceholder: 'Répondre à LUC AI',
    composerImagePlaceholder: 'Décrivez l’image ou le schéma à générer...',
    composerVideoPlaceholder: 'Décrivez la vidéo et le mouvement à générer...',
    composerAttachPlaceholder: 'Posez une question sur vos pièces jointes...',
    sendMessage: 'Envoyer',
    stopGeneration: 'Arrêter la réponse',
    thinking: 'LUC AI est en train de répondre',
    generatingVisual: 'Génération de l’image et du schéma éducatif',
    generatingVideo: 'Génération de la vidéo IA...',
    loadMoreConversations: 'Charger plus de discussions',
    loadOlderMessages: 'Charger les messages précédents',
    loadingOlderMessages: 'Chargement des messages précédents...',
    noMoreMessages: 'Début de la discussion',
    studyOrientation: 'Guide d’étude',
    voiceMode: 'Mode vocal',
    createImage: 'Créer une image IA',
    createVideo: 'Créer une vidéo IA',
    toolsLabel: 'Outils',
  },
};

export function getUiStrings(lang: PreferredLanguage): UiStrings {
  return STRINGS[lang] ?? STRINGS.pt;
}
