import { useState } from "react";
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
  const [sender, setSender] = useState("");
  const [words, setWords] = useState("");
  const [tag, setTag] = useState("Tous les tags");
  const [attachment, setAttachment] = useState(false);
  const query = [
    sender && `from:${sender}`,
    words,
    tag !== "Tous les tags" && `tag:${tag.toLowerCase()}`,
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
              <b>Recherche avancée</b>
              <small>Combinez plusieurs critères pour retrouver un message.</small>
            </div>
          </div>
          <button type="button" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </header>
        <div className="advanced-search-body">
          <div className="search-form-grid">
            <label>
              <span>Expéditeur</span>
              <input
                autoFocus
                value={sender}
                onChange={(event) => setSender(event.target.value)}
                placeholder="Nom ou adresse e-mail"
              />
            </label>
            <label>
              <span>Destinataire</span>
              <input placeholder="À, Cc ou Cci" />
            </label>
            <label className="full">
              <span>Contient les mots</span>
              <input
                value={words}
                onChange={(event) => setWords(event.target.value)}
                placeholder="Ex. direction artistique"
              />
            </label>
            <label>
              <span>Période</span>
              <select defaultValue="N’importe quand">
                <option>N’importe quand</option>
                <option>Aujourd’hui</option>
                <option>7 derniers jours</option>
                <option>30 derniers jours</option>
                <option>Cette année</option>
              </select>
            </label>
            <label>
              <span>Tag</span>
              <select value={tag} onChange={(event) => setTag(event.target.value)}>
                <option>Tous les tags</option>
                <option>Aura Studio</option>
                <option>Personnel</option>
                <option>Newsletters</option>
                <option>Important</option>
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
                Avec une pièce jointe
              </span>
            </label>
            <label>
              <input type="checkbox" />
              <span>
                <Icon name="star" size={14} />
                Dans les favoris
              </span>
            </label>
            <label>
              <input type="checkbox" />
              <span>
                <Icon name="mail" size={14} />
                Non lus uniquement
              </span>
            </label>
          </div>
          <div className="query-preview">
            <span>Requête</span>
            <code>{query || "Ajoutez un ou plusieurs critères…"}</code>
            {query && <button type="button">Enregistrer la recherche</button>}
          </div>
        </div>
        <footer>
          <button type="button" onClick={onClose}>
            Réinitialiser
          </button>
          <button type="submit">
            <Icon name="search" size={14} />
            Rechercher
          </button>
        </footer>
      </form>
    </div>
  );
}

