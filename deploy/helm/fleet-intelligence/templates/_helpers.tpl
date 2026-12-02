{{- define "fleet-intelligence.labels" -}}
app.kubernetes.io/name: fleet-intelligence
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/part-of: fleet-intelligence
{{- end -}}
