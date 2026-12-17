/** The fixed-asset screens that replace the generic ones (ResourceScreen picks them by the resource key): the
 * register and the asset card, the stocktakes and a count's scanning screen, and the depreciation runs, whose Add
 * opens the calculation with its preview. */
import { useState } from "react";

import type { ResourceMeta } from "@/api/types";

import { ResourceList } from "../ResourceList";
import { DepreciationDialog } from "./depreciation";

export { AssetRegister } from "./register";
export { AssetCard } from "./card";
export { StocktakeList, StocktakePage } from "./stocktake";

export function DepreciationRunList({ meta }: { meta: ResourceMeta }) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <ResourceList meta={meta} onAdd={() => setAdding(true)} />
      {adding ? <DepreciationDialog onClose={() => setAdding(false)} /> : null}
    </>
  );
}
