export type ThemePresetId =
  | 'luxury-gold'
  | 'midnight-purple'
  | 'romantic-pink'
  | 'royal-blue'
  | 'neon-party'
  | 'pastel-dream'
  | 'black-gold'
  | 'rainbow-celebration'
  | 'red-romance'
  | 'custom';

export type AnimationEffect =
  | 'none'
  | 'fadeIn'
  | 'fadeOut'
  | 'zoomIn'
  | 'zoomOut'
  | 'bounce'
  | 'flip'
  | 'rotate'
  | 'slide'
  | 'float'
  | 'pulse'
  | 'glow'
  | 'typewriter'
  | 'shake'
  | 'flip3d'
  | 'parallax'
  | 'particles'
  | 'fireworks'
  | 'confetti'
  | 'fallingHearts'
  | 'floatingBalloons'
  | 'starRain'
  | 'snowfall'
  | 'sparkles';

export type SectionType =
  | 'opening'
  | 'hero'
  | 'message'
  | 'gallery'
  | 'timeline'
  | 'surprise'
  | 'cake'
  | 'video'
  | 'music'
  | 'finalWish';

export type GalleryLayout = 'grid' | 'masonry' | 'slider' | 'cards3d';

export type ImageFilterPreset = 'none' | 'warm' | 'noir' | 'vintage' | 'vivid' | 'soft';

export interface ThemeConfig {
  presetId: ThemePresetId;
  name: string;
  bgColor: string;
  bgGradient: string;
  surfaceColor: string;
  textColor: string;
  mutedTextColor: string;
  buttonColor: string;
  buttonTextColor: string;
  borderColor: string;
  glowColor: string;
  accentColor: string;
  displayFont: string;
  bodyFont: string;
  globalEffect: AnimationEffect;
}

export interface TextBlockStyle {
  id: string;
  content: string;
  fontFamily: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  letterSpacing: number;
  lineHeight: number;
  color: string;
  gradientText: boolean;
  neonText: boolean;
  textShadow: boolean;
  animation: AnimationEffect;
}

export interface GalleryPhoto {
  id: string;
  src: string;
  mediaId?: string;
  caption: string;
  filter: ImageFilterPreset;
  borderStyle: 'none' | 'thin' | 'gold' | 'polaroid';
  animation: AnimationEffect;
}

export interface TimelineMemory {
  id: string;
  date: string;
  title: string;
  description: string;
  imageSrc: string;
  mediaId?: string;
}

export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  sourceType: 'synth' | 'upload' | 'url';
  synthPreset?: 'music-box' | 'champagne-waltz' | 'celestial-piano' | 'party-synth';
  url?: string;
  mediaId?: string;
}

export interface VideoItem {
  id: string;
  title: string;
  url: string;
  mediaId?: string;
  poster?: string;
}

export interface SectionAppearance {
  paddingY: number;
  paddingX: number;
  borderRadius: number;
  shadowDepth: 'none' | 'soft' | 'elevated' | 'glow';
  bgOverride: string;
  textColorOverride: string;
  animation: AnimationEffect;
  animDurationMs: number;
  animDelayMs: number;
  animRepeat: 'once' | 'infinite';
}

export interface BirthdaySection {
  id: string;
  type: SectionType;
  visible: boolean;
  title: string;
  appearance: SectionAppearance;
  // Opening
  openingButtonText?: string;
  openingButtonUrl?: string;
  openingSubtitle?: string;
  openingEffect?: AnimationEffect;
  // Hero
  heroHeading?: string;
  heroSubtitle?: string;
  heroImageSrc?: string;
  heroImageMediaId?: string;
  heroCtaText?: string;
  heroCtaUrl?: string;
  showCountdown?: boolean;
  // Message / Letter
  letterSalutation?: string;
  letterSignature?: string;
  textBlocks?: TextBlockStyle[];
  // Gallery
  galleryLayout?: GalleryLayout;
  photos?: GalleryPhoto[];
  // Timeline
  memories?: TimelineMemory[];
  // Surprise Gift Box
  giftLabel?: string;
  giftHiddenTitle?: string;
  giftHiddenMessage?: string;
  // Cake
  cakeImageSrc?: string;
  cakeCandlesCount?: number;
  cakeWishHeading?: string;
  cakeAfterBlowMessage?: string;
  // Video
  videos?: VideoItem[];
  // Music
  tracks?: MusicTrack[];
  autoplayMusic?: boolean;
  loopPlaylist?: boolean;
  // Final Wish
  finalHeadline?: string;
  finalMessage?: string;
  finalCtaText?: string;
  finalCtaUrl?: string;
  finalEffect?: AnimationEffect;
}

export interface ProjectSettings {
  websiteTitle: string;
  seoDescription: string;
  faviconEmoji: string;
  customCursor: 'default' | 'sparkle' | 'heart' | 'gold-ring';
  pageTransition: 'fade' | 'slide' | 'curtain';
  presentationMode?: 'story' | 'scroll';
  bgSongTitle?: string;
  bgSongUrl?: string;
  bgSongMediaId?: string;
  bgSongAutoplay?: boolean;
  loadingScreenEnabled: boolean;
  loadingMessage: string;
  mobileCompactPadding: boolean;
  mobileCenterAlign: boolean;
}

export interface BirthdayProject {
  id: string;
  ownerId: string;
  title: string;
  slug: string;
  celebrantName: string;
  celebrantAge: number;
  birthdayDate: string;
  category: string;
  status: 'draft' | 'published';
  visibility: 'public' | 'private';
  isPasswordProtected: boolean;
  passwordHint: string;
  expiresAt: number;
  themeConfig: ThemeConfig;
  settings: ProjectSettings;
  sections: BirthdaySection[];
  createdAt: string;
  updatedAt: string;
  publishedAt: number;
  publishedShareUrl?: string;
  publishMode?: 'server' | 'static';
}

export interface MediaItem {
  id: string;
  ownerId: string;
  projectId: string;
  name: string;
  mediaType: 'image' | 'gif' | 'audio' | 'video';
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
  externalUrl: string;
  filters: {
    brightness: number;
    contrast: number;
    saturate: number;
    preset: ImageFilterPreset;
  };
  createdAt: string;
}

export interface ProjectVersion {
  id: string;
  ownerId: string;
  projectId: string;
  label: string;
  snapshot: Omit<BirthdayProject, 'createdAt' | 'updatedAt'>;
  createdAt: string;
}

export interface BirthdayTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  accentPreview: string;
  themeConfig: ThemeConfig;
  settings: ProjectSettings;
  sections: BirthdaySection[];
}

export interface StudioUser {
  uid: string;
  displayName: string;
  email: string;
}
