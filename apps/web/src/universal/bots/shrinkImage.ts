const AVATAR_SIZE = 192;
const AVATAR_LIMIT = 190_000;

/** A picture is sent with every bot list, so it's kept small: a centered square, 192 pixels wide. */
export async function shrinkImageForAvatar(source: Blob): Promise<string> {
  const bitmap = await createImageBitmap(source).catch(() => {
    throw new Error("This file couldn't be read as a picture. Try a PNG, JPEG or WebP image.");
  });
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This picture couldn't be read.");
    context.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      AVATAR_SIZE,
      AVATAR_SIZE,
    );
    for (const quality of [0.9, 0.7, 0.5]) {
      const dataUrl = canvas.toDataURL("image/webp", quality);
      if (dataUrl.length <= AVATAR_LIMIT) return dataUrl;
    }
    throw new Error("This picture is too detailed to use. Try a simpler one.");
  } finally {
    bitmap.close();
  }
}

export const dataUrlToBlob = async (dataUrl: string): Promise<Blob> => {
  const response = await fetch(dataUrl);
  return response.blob();
};
