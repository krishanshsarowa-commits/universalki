import { useAtomValue } from "@effect/atom-react";
import {
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type EnvironmentId,
  type UniversalPrepareInput,
} from "@t3tools/contracts";
import { FileIcon, LoaderIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { ComposerFileAttachment, ComposerImageAttachment } from "../composerDraftStore";
import { fileAttachmentStagingLimit } from "../components/chat/composerAttachmentFiles";
import {
  awaitAttachmentUploads,
  readAttachmentUpload,
  refreshExpiredAttachmentUploads,
  releaseAttachmentUpload,
  retryAttachmentUpload,
  startAttachmentUpload,
  useAttachmentUploadStore,
} from "../lib/attachmentUploadQueue";
import { prepareImageForAttachment } from "../lib/imageCompression";
import { randomUUID } from "../lib/utils";
import { environmentServerConfigsAtom } from "../state/server";
import { admitChatStartFiles, chatStartFileStatus } from "./chatStartFiles";

type ChatStartAttachment = ComposerImageAttachment | ComposerFileAttachment;
type StartAttachments = NonNullable<UniversalPrepareInput["firstMessageAttachments"]>;

/**
 * Files for the Chat start screen. They upload as soon as they're added, through the same queue
 * as the chat's own message box, and go with the first message. Anything not sent is released
 * when it's removed or the screen closes.
 */
export function useChatStartAttachments(environmentId: EnvironmentId) {
  const serverConfig = useAtomValue(environmentServerConfigsAtom).get(environmentId) ?? null;
  const maxFileBytes = fileAttachmentStagingLimit({
    attachmentUploadsCapabilityKnown: serverConfig !== null,
    supportsAttachmentUploads: serverConfig !== null,
    maxFileAttachmentBytes:
      serverConfig?.environment.capabilities.fileAttachments?.maxUploadBytes ?? null,
  });
  const [attachments, setAttachments] = useState<ReadonlyArray<ChatStartAttachment>>([]);
  const [preparing, setPreparing] = useState<ReadonlyArray<{ id: string; name: string }>>([]);
  const [problem, setProblem] = useState("");
  const uploads = useAttachmentUploadStore((state) => state.uploadsByImageId);
  const attachmentsRef = useRef(attachments);
  const preparingRef = useRef(0);
  const mountedRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the uploads this screen holds on the PC when it closes
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // Sent files were already copied into the chat, so this only drops the uploaded originals.
      for (const attachment of attachmentsRef.current) {
        releaseAttachmentUpload(attachment.id);
        if (attachment.type === "image") URL.revokeObjectURL(attachment.previewUrl);
      }
      attachmentsRef.current = [];
    };
  }, []);

  const keep = (attachment: ChatStartAttachment) => {
    attachmentsRef.current = [...attachmentsRef.current, attachment];
    setAttachments(attachmentsRef.current);
    startAttachmentUpload({ environmentId, image: attachment });
  };

  const add = async (picked: ReadonlyArray<File>) => {
    if (picked.length === 0) return;
    const admission = admitChatStartFiles({
      picked,
      alreadyAttached: attachmentsRef.current.length + preparingRef.current,
      maxFileBytes,
      newId: randomUUID,
    });
    setProblem(admission.problem ?? "");
    for (const file of admission.files) keep(file);
    const waiting = admission.images.map((file) => ({ id: randomUUID(), name: file.name, file }));
    if (waiting.length === 0) return;
    preparingRef.current += waiting.length;
    setPreparing((current) => [...current, ...waiting.map(({ id, name }) => ({ id, name }))]);
    for (const { id, name, file } of waiting) {
      // Large photos are made smaller first, the way the chat's own message box does it.
      const result = await prepareImageForAttachment(
        file,
        PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
      ).catch(() => ({ ok: false, reason: "unreadable" }) as const);
      preparingRef.current -= 1;
      if (!mountedRef.current) return;
      setPreparing((current) => current.filter((entry) => entry.id !== id));
      if (!result.ok) {
        setProblem(
          result.reason === "unreadable"
            ? `'${name}' could not be read as a picture.`
            : `'${name}' is too large to attach, even made smaller.`,
        );
        continue;
      }
      keep({
        type: "image",
        id,
        name: name || "image",
        mimeType: result.file.type,
        sizeBytes: result.file.size,
        previewUrl: URL.createObjectURL(result.file),
        file: result.file,
      });
    }
  };

  const remove = (id: string) => {
    const attachment = attachmentsRef.current.find((entry) => entry.id === id);
    if (!attachment) return;
    releaseAttachmentUpload(id);
    if (attachment.type === "image") URL.revokeObjectURL(attachment.previewUrl);
    attachmentsRef.current = attachmentsRef.current.filter((entry) => entry.id !== id);
    setAttachments(attachmentsRef.current);
  };

  const retry = (id: string) => {
    const attachment = attachmentsRef.current.find((entry) => entry.id === id);
    if (attachment) retryAttachmentUpload({ environmentId, image: attachment });
  };

  const statusOf = (attachment: ChatStartAttachment) =>
    chatStartFileStatus(uploads[attachment.id], attachment.sizeBytes);
  const states = attachments.map((attachment) => statusOf(attachment).state);
  const notReady =
    preparing.length > 0
      ? "Waiting for files to finish uploading"
      : states.includes("failed")
        ? "A file didn't upload. Retry it or remove it."
        : states.includes("uploading")
          ? "Waiting for files to finish uploading"
          : null;

  /** The uploaded files, checked again just before sending; null if one isn't ready. */
  const forSending = async (): Promise<StartAttachments | null> => {
    const current = attachmentsRef.current;
    if (current.length === 0) return [];
    // An upload the PC has since thrown away goes up again here.
    await refreshExpiredAttachmentUploads({ environmentId, images: current });
    await awaitAttachmentUploads(current.map((attachment) => attachment.id));
    const sent: Array<StartAttachments[number]> = [];
    for (const attachment of current) {
      const upload = readAttachmentUpload(attachment.id);
      if (upload?.status !== "ready" || upload.environmentId !== environmentId) return null;
      sent.push({
        type: attachment.type,
        id: upload.attachmentId,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
      });
    }
    return sent;
  };

  return {
    attachments,
    preparing,
    problem,
    notReady,
    add,
    remove,
    retry,
    statusOf,
    forSending,
  };
}

export function ChatStartAttachmentList(props: {
  readonly attachments: ReturnType<typeof useChatStartAttachments>;
}) {
  const { attachments, preparing, statusOf, remove, retry } = props.attachments;
  if (attachments.length === 0 && preparing.length === 0) return null;
  return (
    <ul aria-label="Attached files" className="flex flex-wrap gap-2 px-2 pb-2">
      {attachments.map((attachment) => {
        const status = statusOf(attachment);
        return (
          <li
            key={attachment.id}
            className="flex max-w-64 items-center gap-2 rounded-lg border border-border bg-background/60 py-1 pr-1 pl-1 text-xs"
          >
            {attachment.type === "image" ? (
              <img
                src={attachment.previewUrl}
                alt=""
                className="size-8 shrink-0 rounded object-cover"
              />
            ) : (
              <span className="grid size-8 shrink-0 place-items-center rounded bg-accent">
                <FileIcon className="size-4" aria-hidden />
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{attachment.name}</span>
              <span
                className={
                  status.state === "failed"
                    ? "block truncate text-destructive"
                    : "block truncate text-muted-foreground"
                }
              >
                {status.label}
              </span>
            </span>
            {status.state === "failed" ? (
              <button
                type="button"
                className="cursor-pointer rounded p-1 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                aria-label={`Retry ${attachment.name}`}
                onClick={() => retry(attachment.id)}
              >
                <RotateCcwIcon className="size-3.5" aria-hidden />
              </button>
            ) : null}
            <button
              type="button"
              className="cursor-pointer rounded p-1 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              aria-label={`Remove ${attachment.name}`}
              onClick={() => remove(attachment.id)}
            >
              <XIcon className="size-3.5" aria-hidden />
            </button>
          </li>
        );
      })}
      {preparing.map((entry) => (
        <li
          key={entry.id}
          className="flex max-w-64 items-center gap-2 rounded-lg border border-border bg-background/60 py-1 pr-2 pl-1 text-xs text-muted-foreground"
        >
          <span className="grid size-8 shrink-0 place-items-center rounded bg-accent">
            <LoaderIcon className="size-4 animate-spin" aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block truncate font-medium text-foreground">{entry.name}</span>
            <span className="block">Preparing…</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
