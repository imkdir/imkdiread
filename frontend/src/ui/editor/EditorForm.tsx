import type { ComponentProps, ReactNode } from "react";
import { PanelBody, PanelSurface, type PanelSurfaceProps } from "../panel";
import { EditorHeader } from "./EditorControls";

type FormSurfaceProps = Omit<Extract<PanelSurfaceProps, { as: "form" }>, "as" | "children">;

/** Shared editor chrome. Slots preserve the original issue/footer placement without new DOM layers. */
export function EditorForm({ header, beforeBody, afterBody, children, ...form }: FormSurfaceProps & {
  header: ComponentProps<typeof EditorHeader>;
  beforeBody?: ReactNode;
  afterBody?: ReactNode;
  children: ReactNode;
}) {
  return <PanelSurface {...form} as="form">
    <EditorHeader {...header} />
    {beforeBody}
    <PanelBody gap="md" className="plato-form-body">{children}</PanelBody>
    {afterBody}
  </PanelSurface>;
}
