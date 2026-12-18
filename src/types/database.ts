
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "ai_insight_generations": {
                  Row: {
                    "created_at": string,"employee_id": string,"error_code": string | null,"generated_content": Json | null,"id": string,"input_tokens": number | null,"latency_ms": number | null,"model": string | null,"output_tokens": number | null,"prompt_version": string | null,"provider_requests": number | null,"requested_by": string,"schema_version": string | null,"status": Database["public"]['Enums']["insight_generation_status"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"employee_id": string,"error_code"?: string | null,"generated_content"?: Json | null,"id"?: string,"input_tokens"?: number | null,"latency_ms"?: number | null,"model"?: string | null,"output_tokens"?: number | null,"prompt_version"?: string | null,"provider_requests"?: number | null,"requested_by": string,"schema_version"?: string | null,"status"?: Database["public"]['Enums']["insight_generation_status"],"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"employee_id"?: string,"error_code"?: string | null,"generated_content"?: Json | null,"id"?: string,"input_tokens"?: number | null,"latency_ms"?: number | null,"model"?: string | null,"output_tokens"?: number | null,"prompt_version"?: string | null,"provider_requests"?: number | null,"requested_by"?: string,"schema_version"?: string | null,"status"?: Database["public"]['Enums']["insight_generation_status"],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ai_insight_generations_employee_id_fkey"
      columns: ["employee_id"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ai_insight_generations_requested_by_fkey"
      columns: ["requested_by"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    }
                  ]
                },"ai_insights": {
                  Row: {
                    "approved_at": string | null,"approved_by": string | null,"content": NonNullable<Json>,"created_at": string,"created_by": string,"employee_id": string,"generation_id": string,"id": string,"source_first_month": string,"source_last_month": string,"source_review_count": number,"source_review_hash": string,"stale_at": string | null,"status": Database["public"]['Enums']["insight_status"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"content": NonNullable<Json>,"created_at"?: string,"created_by": string,"employee_id": string,"generation_id": string,"id"?: string,"source_first_month": string,"source_last_month": string,"source_review_count": number,"source_review_hash": string,"stale_at"?: string | null,"status"?: Database["public"]['Enums']["insight_status"],"updated_at"?: string
                  }
                  Update: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"content"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string,"employee_id"?: string,"generation_id"?: string,"id"?: string,"source_first_month"?: string,"source_last_month"?: string,"source_review_count"?: number,"source_review_hash"?: string,"stale_at"?: string | null,"status"?: Database["public"]['Enums']["insight_status"],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ai_insights_approved_by_fkey"
      columns: ["approved_by"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ai_insights_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ai_insights_employee_id_fkey"
      columns: ["employee_id"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ai_insights_generation_id_fkey"
      columns: ["generation_id"]
isOneToOne: true
      referencedRelation: "ai_insight_generations"
      referencedColumns: ["id"]
    }
                  ]
                },"employees": {
                  Row: {
                    "auth_user_id": string | null,"created_at": string,"department": string,"email": string,"id": string,"job_title": string,"name": string,"role": Database["public"]['Enums']["app_role"],"start_month": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auth_user_id"?: string | null,"created_at"?: string,"department": string,"email": string,"id"?: string,"job_title": string,"name": string,"role"?: Database["public"]['Enums']["app_role"],"start_month": string,"updated_at"?: string
                  }
                  Update: {
                    "auth_user_id"?: string | null,"created_at"?: string,"department"?: string,"email"?: string,"id"?: string,"job_title"?: string,"name"?: string,"role"?: Database["public"]['Enums']["app_role"],"start_month"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"performance_reviews": {
                  Row: {
                    "attendance": number,"created_at": string,"employee_id": string,"feedback": string,"id": string,"output_quality": number,"review_month": string,"reviewer_id": string,"teamwork": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attendance": number,"created_at"?: string,"employee_id": string,"feedback": string,"id"?: string,"output_quality": number,"review_month": string,"reviewer_id": string,"teamwork": number,"updated_at"?: string
                  }
                  Update: {
                    "attendance"?: number,"created_at"?: string,"employee_id"?: string,"feedback"?: string,"id"?: string,"output_quality"?: number,"review_month"?: string,"reviewer_id"?: string,"teamwork"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "performance_reviews_employee_id_fkey"
      columns: ["employee_id"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "performance_reviews_reviewer_id_fkey"
      columns: ["reviewer_id"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    }
                  ]
                },"review_settings": {
                  Row: {
                    "id": boolean,"period_start": string,"reference_month": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: boolean,"period_start": string,"reference_month": string
                  }
                  Update: {
                    "id"?: boolean,"period_start"?: string,"reference_month"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "create_ai_insight_draft":
{ Args: { "p_content": Json,"p_generation_id": string,"p_input_tokens": number,"p_latency_ms": number,"p_model": string,"p_output_tokens": number,"p_prompt_version": string,"p_schema_version": string,"p_source_hash": string }; Returns: string
                           },
"find_reusable_ai_insight":
{ Args: { "p_employee_id": string,"p_source_hash": string }; Returns: string
                           },
"get_ai_generation_status":
{ Args: { "p_employee_id": string }; Returns: {
              "attempts_24h": number,"failed_24h": number,"input_tokens_24h": number,"last_error_code": string,"last_input_tokens": number,"last_latency_ms": number,"last_output_tokens": number,"last_provider_requests": number,"last_started_at": string,"last_status": Database["public"]['Enums']["insight_generation_status"],"output_tokens_24h": number,"provider_requests_24h": number,"running_since": string,"server_now": string
            }[]
                           },
"get_ai_insight_currency":
{ Args: { "p_insight_id": string }; Returns: boolean
                           },
"get_ai_insight_provenance":
{ Args: { "p_insight_id": string }; Returns: {
              "approved_by_name": string,"created_by_name": string
            }[]
                           },
"get_review_snapshot":
{ Args: { "p_employee_id": string }; Returns: Json
                           },
"start_ai_generation":
{ Args: { "p_cooldown_seconds": number,"p_daily_cap": number,"p_employee_id": string,"p_requested_by": string,"p_stale_seconds": number }; Returns: {
              "outcome": string,"recovered_run_id": string,"retry_after_seconds": number,"run_id": string
            }[]
                           }
          }
          Enums: {
            "app_role": "manager"|"employee","insight_generation_status": "running"|"succeeded"|"failed","insight_status": "draft"|"approved"|"rejected"|"superseded"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            "app_role": ["manager", "employee"],"insight_generation_status": ["running", "succeeded", "failed"],"insight_status": ["draft", "approved", "rejected", "superseded"]
          }
        }
} as const
