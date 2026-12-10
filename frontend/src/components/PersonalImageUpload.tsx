import type { ComponentProps } from "react";
import { PanelImageUpload } from "../ui/panel";
import { usePersonalImage } from "../hooks/usePersonalImage";

export function PersonalImageUpload({ source, ...props }: Omit<ComponentProps<typeof PanelImageUpload>, "url"> & { source?: string | File }) {
  const url = usePersonalImage(source);
  return <PanelImageUpload {...props} url={url} />;
}
