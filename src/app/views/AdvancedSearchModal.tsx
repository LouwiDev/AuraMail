import { useState } from "react";
import { useI18n } from "../../i18n";
import {
  Icon,
} from "../shared";

export default function AdvancedSearchModal({
  onClose,
  onSearch,
}: {
  onClose: () => void;
  onSearch: (value: string) => void;
}) {
  const { t } = useI18n();
  const [sender, setSender] = useState("");
  const [words, setWords] = useState("");
  const [tag, setTag] = useState("all");
  const [attachment, setAttachment] = useState(false);
  const query = [
    sender && `from:${sender}`,
    words,
    tag !== "all" && `tag:${tag.toLowerCase()}`,
    attachment && "has:attachment",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="search-modal-backdrop" onMouseDown={onClose}>
      <form
        className="advanced-search-modal"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          onSearch(words || sender);
        }}
      >
        <header>
          <div>
            <span>
              <Icon name="search" size={17} />
            </span>
            <div>
              <b>{t("views.search.title")}</b>
              <small>{t("views.search.subtitle")}</small>
            </div>
          </div>
          <button type="button" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </header>
        <div className="advanced-search-body">
          <div className="search-form-grid">
            <label>
              <span>{t("views.search.sender")}</span>
              <input
                autoFocus
                value={sender}
                onChange={(event) => setSender(event.target.value)}
                placeholder={t("views.search.senderPlaceholder")}
              />
            </label>
            <label>
              <span>{t("views.search.recipient")}</span>
              <input placeholder={t("views.search.recipientPlaceholder")} />
            </label>
            <label className="full">
              <span>{t("views.search.words")}</span>
              <input
                value={words}
                onChange={(event) => setWords(event.target.value)}
                placeholder={t("views.search.wordsPlaceholder")}
              />
            </label>
            <label>
              <span>{t("views.search.period")}</span>
              <select defaultValue="any">
                <option value="any">{t("views.search.periodAny")}</option>
                <option value="today">{t("views.search.periodToday")}</option>
                <option value="7d">{t("views.search.period7d")}</option>
                <option value="30d">{t("views.search.period30d")}</option>
                <option value="year">{t("views.search.periodYear")}</option>
              </select>
            </label>
            <label>
              <span>{t("views.search.tag")}</span>
              <select value={tag} onChange={(event) => setTag(event.target.value)}>
                <option value="all">{t("views.search.allTags")}</option>
                <option value="Aura Studio">Aura Studio</option>
                <option value="Personnel">{t("views.search.tagPersonal")}</option>
                <option value="Newsletters">{t("views.search.tagNewsletters")}</option>
                <option value="Important">{t("views.search.tagImportant")}</option>
              </select>
            </label>
          </div>
          <div className="search-checks">
            <label>
              <input
                type="checkbox"
                checked={attachment}
                onChange={(event) => setAttachment(event.target.checked)}
              />
              <span>
                <Icon name="paperclip" size={14} />
                {t("views.search.hasAttachment")}
              </span>
            </label>
            <label>
              <input type="checkbox" />
              <span>
                <Icon name="star" size={14} />
                {t("views.search.inStarred")}
              </span>
            </label>
            <label>
              <input type="checkbox" />
              <span>
                <Icon name="mail" size={14} />
                {t("views.search.unreadOnly")}
              </span>
            </label>
          </div>
          <div className="query-preview">
            <span>{t("views.search.queryLabel")}</span>
            <code>{query || t("views.search.queryEmpty")}</code>
            {query && <button type="button">{t("views.search.saveSearch")}</button>}
          </div>
        </div>
        <footer>
          <button type="button" onClick={onClose}>
            {t("views.search.reset")}
          </button>
          <button type="submit">
            <Icon name="search" size={14} />
            {t("views.search.submit")}
          </button>
        </footer>
      </form>
    </div>
  );
}

