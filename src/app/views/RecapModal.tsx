import { useEffect, useState } from "react";
import { useI18n } from "../../i18n";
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
  const { t } = useI18n();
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
              <b>{t("views.recap.title")}</b>
              <small>{ready ? t("views.recap.ready") : t("views.recap.analyzing")}</small>
            </span>
          </div>
          <button onClick={onClose} aria-label={t("views.recap.closeAria")}>
            <Icon name="close" size={18} />
          </button>
        </header>

        {!ready ? (
          <div className="recap-loading">
            <div className="recap-loading-icon">
              <Icon name="sparkles" size={20} />
            </div>
            <h2>{t("views.recap.preparing")}</h2>
            <p>{t("views.recap.reading")}</p>
            <div className="recap-progress">
              <i />
            </div>
            <div className="recap-loading-steps">
              <span className="done">
                <Icon name="check" size={12} />
                {t("views.recap.emailsRead", { count: emails.length })}
              </span>
              <span>
                <i />
                {t("views.recap.deadlines")}
              </span>
              <span>
                <i />
                {t("views.recap.actions")}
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
                <p>
                  {accountName
                    ? t("views.recap.greeting", { name: accountName })
                    : t("views.recap.greetingNoName")}
                </p>
                <h2>
                  {urgentEmails.length > 0
                    ? t("views.recap.urgentSummary", { count: urgentEmails.length })
                    : t("views.recap.upToDate")}
                </h2>
              </div>
            </div>

            <div className="recap-stats">
              <div>
                <b>{unreadCount}</b>
                <span>{t("views.recap.statUnread")}</span>
              </div>
              <div>
                <b>{deadlineEmails.length}</b>
                <span>{t("views.recap.statDeadlines")}</span>
              </div>
              <div>
                <b>{urgentEmails.length}</b>
                <span>{t("views.recap.statUrgent")}</span>
              </div>
            </div>

            {topPriorityEmail && (
              <div className="recap-priority">
                <div className="recap-priority-head">
                  <span>{t("views.recap.handleFirst")}</span>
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
                        ? t("views.recap.detectedDeadline", {
                            date: formatAuraDate(topPriorityEmail.deadline, dateFormat),
                          })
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
                  <b>{t("views.recap.datesToKeep", { count: deadlineEmails.length })}</b>
                  <p>
                    {deadlineEmails[0]
                      ? t("views.recap.nextDeadline", {
                          date: formatAuraDate(deadlineEmails[0].deadline, dateFormat),
                          sender: deadlineEmails[0].sender,
                        })
                      : t("views.recap.noDeadline")}
                  </p>
                </div>
                <Icon name="arrowLeft" size={15} />
              </button>
              <button onClick={() => onOpenInbox()}>
                <span className="recap-point-icon replies">
                  <Icon name="reply" size={17} />
                </span>
                <div>
                  <b>{t("views.recap.urgentMessages", { count: urgentEmails.length })}</b>
                  <p>
                    {urgentEmails[0]
                      ? t("views.recap.fromSubject", {
                          sender: urgentEmails[0].sender,
                          subject: urgentEmails[0].subject,
                        })
                      : t("views.recap.openInbox")}
                  </p>
                </div>
                <Icon name="arrowLeft" size={15} />
              </button>
            </div>

            <footer>
              <span>
                <i />
                {t("views.recap.generatedOn", { count: emails.length })}
              </span>
              <button onClick={onClose}>{t("views.recap.gotIt")}</button>
            </footer>
          </div>
        )}
      </section>
    </div>
  );
}

