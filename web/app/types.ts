import type { Capabilities } from '../../src/connectors/types';
import type { PublicMessage } from '../../src/service';
import type { HomeNetwork } from '../siteAddress';

export type Me = {
  user: {
    id: string;
    familyId: string;
    role: 'parent' | 'child';
    name: string;
  };
  csrf: string;
  connector: 'mock' | 'baileys' | 'waha';
  capabilities: Partial<Capabilities>;
  connection: string;
  idleMs: number | null;
  maxMedia: number;
  senderLabel?: string;
  /** A child: word alerts are on for this account. */
  safetyActive?: boolean;
  /** Parent only: the local message check is on for a child. */
  messageCheck?: boolean;
  /** A child: what using the parent's account shows other people (the parent's switches). */
  sharing?: { read: boolean; typing: boolean; polls: boolean };
  siteOrigin?: string;
  homeNetwork?: HomeNetwork;
};
export type Group = { id: string; title: string; canRead: boolean; last?: PublicMessage; lastMessageTime?: number; unreadCount?: number; kind?: 'group' | 'direct' };
