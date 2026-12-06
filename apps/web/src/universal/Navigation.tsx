import { Bot, MessageCircle, Code2 } from "lucide-react";

/** Opened from the command palette. The sidebar reaches these through the mode switcher. */
export const UNIVERSAL_MODE_LINKS = [
  { id: "chat", label: "UniversalKi Chat", icon: MessageCircle },
  { id: "build", label: "UniversalKi Build", icon: Code2 },
  { id: "bots", label: "UniversalKi Bots", icon: Bot },
] as const;
