import { Flower2, MessageCircleHeart, Sun } from 'lucide-react';

export const time = (n: number) =>
  new Intl.DateTimeFormat('he-IL', { hour: '2-digit', minute: '2-digit' }).format(n);
export const profileIcons: Record<string, typeof Flower2> = { flower: Flower2, heart: MessageCircleHeart, sun: Sun };
