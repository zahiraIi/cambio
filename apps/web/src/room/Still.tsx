/** A picture of the room, for pages without the 3D one and while it loads. Made by photographing the menu. */
export function Still() {
  return (
    <picture>
      <source media="(orientation: portrait)" srcSet="/room-tall.webp" />
      <img className="still" src="/room.webp" width={1600} height={1000} alt="" fetchPriority="high" decoding="async" />
    </picture>
  );
}
