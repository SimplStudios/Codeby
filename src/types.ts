export interface User {
  id: string;
  username: string;
  email: string;
  role: 'user' | 'admin';
  avatarUrl: string;
  bio: string;
  isTrusted: boolean;
  emailVerified: boolean;
  verificationRequested: boolean;
  isBanned: boolean;
  isFlagged: boolean;
  hideFollowerCount: boolean;
  dmPolicy: 'open' | 'everyone' | 'followers' | 'friends' | 'disabled';
  flagReason?: string;
}

export interface CollaboratorInfo {
  id: string;
  username: string;
  avatarUrl: string;
  isTrusted: boolean;
}

export interface Creation {
  id: string;
  authorId: string;
  authorUsername: string;
  authorAvatarUrl: string;
  authorTrusted: boolean;
  collaborators?: CollaboratorInfo[];
  title: string;
  slug: string;
  description: string;
  tags: string[];
  htmlCode: string;
  cssCode: string;
  jsCode: string;
  isSingleFile: boolean;
  lineCount: number;
  byteSize: number;
  minified: boolean;
  visibility: 'public' | 'private' | 'invite';
  inviteCode?: string;
  hasInviteCode: boolean;
  customPageEnabled: boolean;
  allowDownload: boolean;
  copyrightCredit: boolean;
  license: 'mit' | 'cc_by' | 'cc_by_nc' | 'all_rights_credit' | 'cc0';
  remixedFromId: string | null;
  remixedCreditText: string;
  isFeatured: boolean;
  isPinned: boolean;
  thumbnailUrl: string;
  viewsCount: number;
  likesCount: number;
  avgRating: number;
  ratingCount: number;
  commentsCount: number;
  createdAt: string;
  updatedAt: string;
  likedByViewer: boolean;
  savedByViewer: boolean;
}

export interface CommentItem {
  id: string;
  creationId: string;
  userId: string;
  username: string;
  avatarUrl: string;
  isTrusted: boolean;
  body: string;
  createdAt: string;
}

export interface CreatorProfile {
  id: string;
  username: string;
  avatarUrl: string;
  bio: string;
  isTrusted: boolean;
  hideFollowerCount: boolean;
  dmPolicy: 'open' | 'everyone' | 'followers' | 'friends' | 'disabled';
  followersCount: number | null;
  followingCount: number;
  isFollowing: boolean;
  isFriend: boolean;
  isBlocked: boolean;
}

export interface ContactThread {
  id: string;
  username: string;
  avatarUrl: string;
  isTrusted: boolean;
  dmPolicy: string;
  isFollowing: boolean;
  isFriend: boolean;
}

export interface DmRequestItem {
  id: string;
  senderId: string;
  recipientId: string;
  peerId: string;
  peerUsername: string;
  peerAvatarUrl: string;
  peerTrusted: boolean;
  direction: 'incoming' | 'outgoing';
  status: 'pending' | 'accepted' | 'declined';
  createdAt: string;
}

export type MessageFormat = 'text' | 'markdown' | 'gif' | 'html';

export interface ChatMessage {
  id: string;
  senderId: string;
  recipientId: string;
  body: string;
  isHtml: boolean;
  format: MessageFormat;
  createdAt: string;
}

export interface InspectedElement {
  tag: string;
  id: string;
  classes: string;
  width: number;
  height: number;
  color: string;
  backgroundColor: string;
  fontFamily: string;
  fontSize: string;
  outerHtml: string;
}

export type AppRoute =
  | { page: 'landing' }
  | { page: 'home' }
  | { page: 'trending' }
  | { page: 'library' }
  | { page: 'saved' }
  | { page: 'publish'; editId?: string; remixId?: string }
  | { page: 'project'; id: string }
  | { page: 'customPage'; customPath: string }
  | { page: 'profile'; username: string }
  | { page: 'messages'; peerId?: string }
  | { page: 'settings' }
  | { page: 'admin' }
  | { page: 'terms' }
  | { page: 'privacy' };
