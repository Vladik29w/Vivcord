export interface SendMessageOptions {
  text: string;
  file?: File | null;
  groupId?: string;
}

export interface TextSendTask {
  tempId: string;
  conversationId: string;
  text: string;
}

export interface GifSendTask {
  tempId: string;
  conversationId: string;
  gifUrl: string;
}

export interface AttachmentSendTask {
  tempId: string;
  conversationId: string;
  text: string;
  file: File;
}

export interface MessagingFeatureState {
  conversationId: string | null;
  activeUploads: number;
}
