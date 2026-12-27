declare module "@jscad/stl-serializer" {
  interface SerializeOptions {
    binary?: boolean;
  }

  function serialize(
    options: SerializeOptions,
    ...geometries: unknown[]
  ): ArrayBuffer[];
  export { serialize };

  const serializer: {
    serialize: (
      options: SerializeOptions,
      ...geometries: unknown[]
    ) => ArrayBuffer[];
  };

  export default serializer;
}

declare module "@jscad/modeling/src/operations/modifiers/snapPolygons" {
  import type { Poly3 } from "@jscad/modeling/src/geometries/types";
  export default function snapPolygons(epsilon: number, polygons: Poly3[]): Poly3[];
}

declare module "@jscad/modeling/src/operations/modifiers/insertTjunctions" {
  import type { Poly3 } from "@jscad/modeling/src/geometries/types";
  export default function insertTjunctions(polygons: Poly3[]): Poly3[];
}

declare module "@jscad/modeling/src/operations/modifiers/triangulatePolygons" {
  import type { Poly3 } from "@jscad/modeling/src/geometries/types";
  export default function triangulatePolygons(epsilon: number, polygons: Poly3[]): Poly3[];
}

declare module "@jscad/stl-serializer/CSGToStlb" {
  import type { Geom3 } from "@jscad/modeling/src/geometries/types";
  export function serializeBinary(objects: Geom3[], options: object): ArrayBuffer[];
}
