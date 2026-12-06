import asteroid from "./avatars/asteroid.svg";
import blackHole from "./avatars/black-hole.svg";
import comet from "./avatars/comet.svg";
import earth from "./avatars/earth.svg";
import galaxy from "./avatars/galaxy.svg";
import iceGiant from "./avatars/ice-giant.svg";
import mars from "./avatars/mars.svg";
import moon from "./avatars/moon.svg";
import nebula from "./avatars/nebula.svg";
import saturn from "./avatars/saturn.svg";
import star from "./avatars/star.svg";
import sun from "./avatars/sun.svg";

export const BOT_CHARACTERS = [
  { id: "star", label: "Star", url: star },
  { id: "galaxy", label: "Galaxy", url: galaxy },
  { id: "moon", label: "Moon", url: moon },
  { id: "comet", label: "Comet", url: comet },
  { id: "saturn", label: "Ringed planet", url: saturn },
  { id: "asteroid", label: "Asteroid", url: asteroid },
  { id: "nebula", label: "Nebula", url: nebula },
  { id: "black-hole", label: "Black hole", url: blackHole },
  { id: "sun", label: "Sun", url: sun },
  { id: "earth", label: "Earth", url: earth },
  { id: "ice-giant", label: "Ice giant", url: iceGiant },
  { id: "mars", label: "Mars", url: mars },
] as const;

export type BotCharacterId = (typeof BOT_CHARACTERS)[number]["id"];

export const botCharacterUrl = (id: string): string =>
  (BOT_CHARACTERS.find((character) => character.id === id) ?? BOT_CHARACTERS[0]).url;
