import { UNIVERSAL_CHAT_START_MAX_ATTACHMENTS } from "@t3tools/contracts";
import {
  fileAttachmentTooLargeMessage,
  formatAttachmentSize,
} from "@t3tools/client-runtime/state/attachments";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";
import { m } from "../i18n/messages";

import type { ComposerFileAttachment } from "../composerDraftStore";
import {
  classifyComposerAttachmentFile,
  composerFileAttachmentMimeType,
  normalizeComposerImageFileMimeType,
} from "../components/chat/composerAttachmentFiles";
import {
  formatAttachmentUploadProgress,
  type AttachmentUploadState,
} from "../lib/attachmentUploadState";
import { chatTitleFromMessage } from "./chatHistory";

/** What the Chat start screen takes from a pick, drop or paste, and why it left anything out. */
export interface ChatStartAdmission {
  /** Still to be prepared (made small enough) before they upload. */
  readonly images: ReadonlyArray<File>;
  readonly files: ReadonlyArray<ComposerFileAttachment>;
  readonly problem: string | null;
}

/**
 * Sorts picked files the way the chat's own message box does: pictures the AI can see go as
 * images, everything else as a file it can open.
 */
export function admitChatStartFiles(input: {
  readonly picked: ReadonlyArray<File>;
  /** Files already on the screen, including pictures still being prepared. */
  readonly alreadyAttached: number;
  /** null when the PC doesn't take files. */
  readonly maxFileBytes: number | null;
  readonly newId: () => string;
}): ChatStartAdmission {
  const images: File[] = [];
  const files: ComposerFileAttachment[] = [];
  let problem: string | null = null;
  let count = input.alreadyAttached;
  for (const file of input.picked) {
    if (count >= UNIVERSAL_CHAT_START_MAX_ATTACHMENTS) {
      problem = `You can attach up to ${UNIVERSAL_CHAT_START_MAX_ATTACHMENTS} files to a new chat.`;
      break;
    }
    const kind = classifyComposerAttachmentFile(file);
    if (kind === "unsupported-image") {
      problem = `'${file.name}' is a picture type the AI can't read. Use GIF, HEIC, JPEG, PNG or WebP.`;
      continue;
    }
    if (kind === "image") {
      images.push(normalizeComposerImageFileMimeType(file));
      count += 1;
      continue;
    }
    if (input.maxFileBytes === null) {
      problem = "Your PC isn't taking files right now. Try again in a moment.";
      continue;
    }
    if (file.size <= 0) {
      problem = `'${file.name}' is empty or could not be read.`;
      continue;
    }
    if (file.size > input.maxFileBytes) {
      problem = fileAttachmentTooLargeMessage(file.name, input.maxFileBytes);
      continue;
    }
    const mimeType = composerFileAttachmentMimeType(file);
    const typed =
      file.type === mimeType
        ? file
        : new File([file], file.name, { type: mimeType, lastModified: file.lastModified });
    files.push({
      type: "file",
      id: input.newId(),
      name: file.name || "file",
      mimeType,
      sizeBytes: typed.size,
      file: typed,
    });
    count += 1;
  }
  return { images, files, problem };
}

/** The first message and the chat's name. Files can go without text, like in the chat itself. */
export function chatStartText(
  message: string,
  fileNames: ReadonlyArray<string>,
): { readonly text: string; readonly title: string } {
  const text = message.trim();
  if (text || fileNames.length === 0) return { text, title: chatTitleFromMessage(text) };
  const first = chatTitleFromMessage(fileNames[0]!);
  return {
    text: ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
    title: fileNames.length === 1 ? first : `${first} and ${fileNames.length - 1} more`,
  };
}

export interface ChatStartFileStatus {
  readonly state: "uploading" | "ready" | "failed";
  readonly label: string;
}

/** The small line under a file's name. */
export function chatStartFileStatus(
  upload: AttachmentUploadState | undefined,
  sizeBytes: number,
): ChatStartFileStatus {
  const size = formatAttachmentSize(sizeBytes, m, "en");
  if (upload?.status === "ready") return { state: "ready", label: size };
  if (upload?.status === "failed") return { state: "failed", label: upload.reason };
  return {
    state: "uploading",
    label: `${size} · Uploading ${formatAttachmentUploadProgress(upload?.progress ?? 0)}`,
  };
}
