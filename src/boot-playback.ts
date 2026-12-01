/** Preserve the approved array ripples; compress authentication, holds and exit. */
export function bootPlaybackRate(sourceTime: number): number {
  return sourceTime >= 22 && sourceTime < 28.3 ? 1.5 : 3.75;
}

/** Ends before the film's second extraction; the final frames equal the shelf. */
export const BOOT_END_TIME = 1628 / 60;
export function bootAlbumCaption(time: number, album?: {title:string;artist?:string}|null) {
  return time < 25.68 ? {title:"SELECTING ALBUMS...",artist:""} : {title:album?.title??"",artist:album?.artist??""};
}
