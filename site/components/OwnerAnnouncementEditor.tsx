"use client";

import { announcementFieldNames, type AnnouncementFields } from "@/domain/owner-content";
import { OwnerEditBar, OwnerEditFlag, OwnerInlineEdit, OwnerPageDrawer, useOwnerPageEditor } from "./OwnerPageEditor";
import { UpdateAnnouncement, type UpdateAnnouncementProps } from "./UpdateAnnouncement";

export function OwnerAnnouncementEditor({ announcement, ...props }: UpdateAnnouncementProps & { announcement: string }) {
  const editor = useOwnerPageEditor<AnnouncementFields>({ announcement });
  const modeEditable = editor.editing && !!editor.working;
  const fields = editor.enabled ? editor.working ?? props.fields : props.fields;
  const impactLabels = Object.fromEntries(props.lineups.map(({ id, title }) => [id, title]));
  return <>
    <UpdateAnnouncement {...props} fields={fields} edit={modeEditable ? panel => (
      <OwnerInlineEdit label={"编辑" + (panel === "lineup" ? announcementFieldNames.lineupIntro : announcementFieldNames[panel])}
        caption={panel === "announcementTitle" ? undefined : "编辑"} onClick={() => editor.open(panel)} />
    ) : undefined} tools={<div className="patch-owner-tools">
      <OwnerEditBar editor={editor} announcement />
      <OwnerEditFlag editor={editor} caption="编辑公告" />
    </div>} />
    <OwnerPageDrawer editor={editor} kind="announcement" scope={props.fields.announcementTitle} impactLabels={impactLabels} />
  </>;
}
