import { cn } from "@/lib/utils"
import { t } from "@/lib/i18n"
import { Loader2Icon } from "lucide-react"

function Spinner({
  className,
  ...props
}) {
  return (
    <Loader2Icon data-slot="spinner" role="status" aria-label={t("ui.loading")} className={cn("size-4 animate-spin", className)} {...props} />
  )
}

export { Spinner }
