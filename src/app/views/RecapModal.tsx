import { useEffect, useState } from "react";
import {
  type AuraDateFormat,
  type Email,
  Avatar,
  Icon,
  auraMailDark,
  formatAuraDate,
  formatThreadTime,
} from "../shared";

export default function RecapModal({
  emails,
  dateFormat,
  accountName,
  onClose,
  onOpenInbox,
  onOpenDeadlines,
}: {
  emails: Email[];
  dateFormat: AuraDateFormat;
  accountName?: string;
  onClose: () => void;
  onOpenInbox: (emailId?: number) => void;
  onOpenDeadlines: () => void;
}) {
  const [ready, setReady] = useState(false);
  const unreadCount = emails.filter((e) => e.unread).length;
  const deadlineEmails = emails.filter((e) => e.deadline);
  const urgentEmails = emails.filter((e) => e.triageTag === "urgent" || e.tag === "Urgent");
  const topPriorityEmail = urgentEmails[0] || deadlineEmails[0] || emails[0];

  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 700);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div className="recap-backdrop" onMouseDown={onClose}>
      <section className="recap-modal" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <div>
            <img src={auraMailDark} alt="" />
            <span>
              <b>Le topo d’Aura</b>
              <small>{ready ? "Synthèse terminée" : "Analyse de votre boîte en cours"}</small>
            </span>
          </div>
          <button onClick={onClose} aria-label="Fermer le récapitulatif">
            <Icon name="close" size={18} />
          </button>
        </header>

        {!ready ? (
          <div className="recap-loading">
            <div className="recap-loading-icon">
              <Icon name="sparkles" size={20} />
            </div>
            <h2>Aura prépare votre topo…</h2>
            <p>Lecture des priorités, décisions et échéances.</p>
            <div className="recap-progress">
              <i />
            </div>
            <div className="recap-loading-steps">
              <span className="done">
                <Icon name="check" size={12} />
                {emails.length} mails lus
              </span>
              <span>
                <i />
                Échéances
              </span>
              <span>
                <i />
                Actions
              </span>
            </div>
          </div>
        ) : (
          <div className="recap-content">
            <div className="recap-greeting">
              <span>
                <Icon name="sparkles" size={17} />
              </span>
              <div>
                <p>Bonjour {accountName || ""}, voici l’essentiel.</p>
                <h2>
                  {urgentEmails.length > 0
                    ? `${urgentEmails.length} message(s) prioritaire(s) identifié(s) par auradecision-v3.`
                    : "Votre boîte est à jour, aucun message critique en attente."}
                </h2>
              </div>
            </div>

            <div className="recap-stats">
              <div>
                <b>{unreadCount}</b>
                <span>non lus</span>
              </div>
              <div>
                <b>{deadlineEmails.length}</b>
                <span>échéances</span>
              </div>
              <div>
                <b>{urgentEmails.length}</b>
                <span>urgents</span>
              </div>
            </div>

            {topPriorityEmail && (
              <div className="recap-priority">
                <div className="recap-priority-head">
                  <span>À traiter en premier</span>
                  <b>{topPriorityEmail.tag}</b>
                </div>
                <button onClick={() => onOpenInbox(topPriorityEmail.id)}>
                  <Avatar
                    initials={topPriorityEmail.initials}
                    color={topPriorityEmail.color}
                    brand={topPriorityEmail.brand}
                  />
                  <div>
                    <small>
                      {topPriorityEmail.sender} ·{" "}
                      {formatThreadTime(
                        topPriorityEmail.rawTime || topPriorityEmail.time,
                        dateFormat,
                      )}
                    </small>
                    <strong>{topPriorityEmail.subject}</strong>
                    <p>
                      {topPriorityEmail.deadline
                        ? `Échéance détectée : ${formatAuraDate(topPriorityEmail.deadline, dateFormat)}`
                        : topPriorityEmail.preview}
                    </p>
                  </div>
                  <Icon name="arrowLeft" size={17} />
                </button>
              </div>
            )}

            <div className="recap-points">
              <button onClick={onOpenDeadlines}>
                <span className="recap-point-icon deadline">
                  <Icon name="calendar" size={17} />
                </span>
                <div>
                  <b>{deadlineEmails.length} date(s) à garder en tête</b>
                  <p>
                    {deadlineEmails[0]
                      ? `Prochaine : ${formatAuraDate(deadlineEmails[0].deadline, dateFormat)} (${deadlineEmails[0].sender})`
                      : "Aucune échéance détectée pour le moment."}
                  </p>
                </div>
                <Icon name="arrowLeft" size={15} />
              </button>
              <button onClick={() => onOpenInbox()}>
                <span className="recap-point-icon replies">
                  <Icon name="reply" size={17} />
                </span>
                <div>
                  <b>{urgentEmails.length} message(s) urgent(s)</b>
                  <p>
                    {urgentEmails[0]
                      ? `De ${urgentEmails[0].sender} : ${urgentEmails[0].subject}`
                      : "Ouvrir la boîte de réception"}
                  </p>
                </div>
                <Icon name="arrowLeft" size={15} />
              </button>
            </div>

            <footer>
              <span>
                <i />
                Topo généré sur {emails.length} messages
              </span>
              <button onClick={onClose}>C’est noté</button>
            </footer>
          </div>
        )}
      </section>
    </div>
  );
}

