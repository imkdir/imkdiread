import { resolveApiUrl } from "../utils/APIClient";
import { AppIcon } from "../ui/icon/AppIcon";
import "./AuthorRowAvatar.css";

export const authorRowAvatarClass = "authors-dashboard__row-avatar";

export function AuthorRowAvatar({ source }: { source?: string | null }) {
  return source ? <img src={resolveApiUrl(source)} alt="" className={authorRowAvatarClass} /> :
    <span className={`${authorRowAvatarClass} authors-dashboard__row-avatar--empty`} aria-hidden="true"><AppIcon name="users" size={14} /></span>;
}
