import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Mail, MessageCircle } from 'lucide-react'
import { useTheme } from '../theme/ThemeProvider'

const LEGAL_LINKS = [
  { to: '/legal/terms', key: 'legal.footerTerms' },
  { to: '/legal/privacy', key: 'legal.footerPrivacy' },
  { to: '/legal/cookies', key: 'legal.footerCookies' },
  { to: '/legal/notice', key: 'legal.footerNotice' },
  { to: '/legal/refunds', key: 'legal.footerRefunds' },
]

const CONTACT_EMAIL = 'manriquezmiranda@gmail.com'
const WHATSAPP_ES = '56976146409'
const WHATSAPP_EN = '353838303206'

function resolveLang(lng) {
  const code = (lng || 'es').toLowerCase()
  if (code.startsWith('en')) return 'en'
  if (code.startsWith('pt')) return 'pt'
  return 'es'
}

export default function SiteFooter({ className = '' }) {
  const { t, i18n } = useTranslation()
  const { theme } = useTheme()
  const isDark = theme === 'dark'
  const lang = resolveLang(i18n.language)
  const whatsappDigits = lang === 'en' ? WHATSAPP_EN : WHATSAPP_ES
  const whatsappDisplay = lang === 'en' ? '+353 83 830 3206' : '+56 9 7614 6409'

  const muted = isDark ? 'text-cyan-300/70' : 'text-cyan-600'
  const heading = isDark ? 'text-cyan-50' : 'text-cyan-950'
  const link = isDark
    ? 'text-cyan-100/85 hover:text-white'
    : 'text-cyan-800 hover:text-cyan-950'
  const border = isDark ? 'border-cyan-800/60' : 'border-cyan-100'

  return (
    <footer className={`mt-auto shrink-0 border-t ${border} ${className}`}>
      <div className="mx-auto grid w-full max-w-6xl gap-8 px-4 py-10 sm:grid-cols-2 sm:gap-12">
        <div>
          <h2 className={`font-display text-sm font-semibold tracking-wide ${heading}`}>
            {t('legal.footerLegalHeading')}
          </h2>
          <ul className="mt-4 space-y-2 text-sm">
            {LEGAL_LINKS.map(({ to, key }) => (
              <li key={to}>
                <Link to={to} className={`underline-offset-2 hover:underline ${link}`}>
                  {t(key)}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h2 className={`font-display text-sm font-semibold tracking-wide ${heading}`}>
            {t('legal.footerContactHeading')}
          </h2>
          <ul className="mt-4 space-y-3 text-sm">
            <li>
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className={`inline-flex items-center gap-2 underline-offset-2 hover:underline ${link}`}
              >
                <Mail size={16} className="shrink-0 opacity-80" aria-hidden />
                {CONTACT_EMAIL}
              </a>
            </li>
            <li>
              <a
                href={`https://wa.me/${whatsappDigits}`}
                target="_blank"
                rel="noreferrer"
                className={`inline-flex items-center gap-2 underline-offset-2 hover:underline ${link}`}
              >
                <MessageCircle size={16} className="shrink-0 opacity-80" aria-hidden />
                WhatsApp {whatsappDisplay}
              </a>
            </li>
          </ul>
        </div>
      </div>

      <div className={`border-t px-4 py-5 text-center text-sm ${border} ${muted}`}>
        © {new Date().getFullYear()} Profipaws
      </div>
    </footer>
  )
}
