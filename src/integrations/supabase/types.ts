export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.4"
  }
  public: {
    Tables: {
      import_batches: {
        Row: {
          batch_name: string | null
          duplicate_action: string
          duplicate_rows: number
          failed_details: Json | null
          failed_rows: number
          file_name: string
          id: string
          imported_at: string
          imported_by: string
          imported_rows: number
          skipped_rows: number
          total_rows: number
          updated_rows: number
          valid_rows: number
        }
        ComputedFields: never
        Insert: {
          batch_name?: string | null
          duplicate_action?: string
          duplicate_rows?: number
          failed_details?: Json | null
          failed_rows?: number
          file_name: string
          id?: string
          imported_at?: string
          imported_by: string
          imported_rows?: number
          skipped_rows?: number
          total_rows?: number
          updated_rows?: number
          valid_rows?: number
        }
        Update: {
          batch_name?: string | null
          duplicate_action?: string
          duplicate_rows?: number
          failed_details?: Json | null
          failed_rows?: number
          file_name?: string
          id?: string
          imported_at?: string
          imported_by?: string
          imported_rows?: number
          skipped_rows?: number
          total_rows?: number
          updated_rows?: number
          valid_rows?: number
        }
        Relationships: []
      }
      itinerary_analysis: {
        Row: {
          additional_destinations_json: Json | null
          adults_count: number | null
          advisory_insights_json: Json | null
          advisory_summary: string | null
          airline_names_json: Json | null
          attachment_id: string | null
          children_count: number | null
          confidence_notes: string | null
          created_at: string
          currency: string | null
          customer_name: string | null
          decision_flags_json: Json | null
          destination_city: string | null
          destination_country: string | null
          domestic_or_international: string | null
          duration_days: number | null
          duration_nights: number | null
          emi_candidate: boolean | null
          enrichment_status_json: Json | null
          exclusions_text: string | null
          extracted_completeness_score: number | null
          extracted_fields_json: Json | null
          extracted_snippets_json: Json | null
          extraction_warnings_json: NonNullable<Json>
          file_count: number
          file_names_json: NonNullable<Json>
          flight_arrival_time: string | null
          flight_departure_time: string | null
          hotel_check_in: string | null
          hotel_check_out: string | null
          hotel_names_json: Json | null
          id: string
          inclusions_text: string | null
          infants_count: number | null
          insurance_candidate: boolean | null
          insurance_mentioned: boolean | null
          lead_id: string
          missing_fields_json: Json | null
          next_inputs_needed_json: Json | null
          package_mode: string | null
          parsing_confidence: string | null
          pg_candidate: boolean | null
          price_per_person: number | null
          raw_text: string | null
          sectors_json: Json | null
          seller_questions_json: Json | null
          total_price: number | null
          travel_agent_name: string | null
          travel_end_date: string | null
          travel_start_date: string | null
          traveler_questions_json: Json | null
          traveller_count_total: number | null
          unlockable_modules_json: Json | null
          updated_at: string
          uploaded_by_audience: string | null
          visa_mentioned: boolean | null
        }
        ComputedFields: never
        Insert: {
          additional_destinations_json?: Json | null
          adults_count?: number | null
          advisory_insights_json?: Json | null
          advisory_summary?: string | null
          airline_names_json?: Json | null
          attachment_id?: string | null
          children_count?: number | null
          confidence_notes?: string | null
          created_at?: string
          currency?: string | null
          customer_name?: string | null
          decision_flags_json?: Json | null
          destination_city?: string | null
          destination_country?: string | null
          domestic_or_international?: string | null
          duration_days?: number | null
          duration_nights?: number | null
          emi_candidate?: boolean | null
          enrichment_status_json?: Json | null
          exclusions_text?: string | null
          extracted_completeness_score?: number | null
          extracted_fields_json?: Json | null
          extracted_snippets_json?: Json | null
          extraction_warnings_json?: NonNullable<Json>
          file_count?: number
          file_names_json?: NonNullable<Json>
          flight_arrival_time?: string | null
          flight_departure_time?: string | null
          hotel_check_in?: string | null
          hotel_check_out?: string | null
          hotel_names_json?: Json | null
          id?: string
          inclusions_text?: string | null
          infants_count?: number | null
          insurance_candidate?: boolean | null
          insurance_mentioned?: boolean | null
          lead_id: string
          missing_fields_json?: Json | null
          next_inputs_needed_json?: Json | null
          package_mode?: string | null
          parsing_confidence?: string | null
          pg_candidate?: boolean | null
          price_per_person?: number | null
          raw_text?: string | null
          sectors_json?: Json | null
          seller_questions_json?: Json | null
          total_price?: number | null
          travel_agent_name?: string | null
          travel_end_date?: string | null
          travel_start_date?: string | null
          traveler_questions_json?: Json | null
          traveller_count_total?: number | null
          unlockable_modules_json?: Json | null
          updated_at?: string
          uploaded_by_audience?: string | null
          visa_mentioned?: boolean | null
        }
        Update: {
          additional_destinations_json?: Json | null
          adults_count?: number | null
          advisory_insights_json?: Json | null
          advisory_summary?: string | null
          airline_names_json?: Json | null
          attachment_id?: string | null
          children_count?: number | null
          confidence_notes?: string | null
          created_at?: string
          currency?: string | null
          customer_name?: string | null
          decision_flags_json?: Json | null
          destination_city?: string | null
          destination_country?: string | null
          domestic_or_international?: string | null
          duration_days?: number | null
          duration_nights?: number | null
          emi_candidate?: boolean | null
          enrichment_status_json?: Json | null
          exclusions_text?: string | null
          extracted_completeness_score?: number | null
          extracted_fields_json?: Json | null
          extracted_snippets_json?: Json | null
          extraction_warnings_json?: NonNullable<Json>
          file_count?: number
          file_names_json?: NonNullable<Json>
          flight_arrival_time?: string | null
          flight_departure_time?: string | null
          hotel_check_in?: string | null
          hotel_check_out?: string | null
          hotel_names_json?: Json | null
          id?: string
          inclusions_text?: string | null
          infants_count?: number | null
          insurance_candidate?: boolean | null
          insurance_mentioned?: boolean | null
          lead_id?: string
          missing_fields_json?: Json | null
          next_inputs_needed_json?: Json | null
          package_mode?: string | null
          parsing_confidence?: string | null
          pg_candidate?: boolean | null
          price_per_person?: number | null
          raw_text?: string | null
          sectors_json?: Json | null
          seller_questions_json?: Json | null
          total_price?: number | null
          travel_agent_name?: string | null
          travel_end_date?: string | null
          travel_start_date?: string | null
          traveler_questions_json?: Json | null
          traveller_count_total?: number | null
          unlockable_modules_json?: Json | null
          updated_at?: string
          uploaded_by_audience?: string | null
          visa_mentioned?: boolean | null
        }
        Relationships: [
          {
            foreignKeyName: "itinerary_analysis_attachment_id_fkey"
            columns: ["attachment_id"]
            isOneToOne: false
            referencedRelation: "lead_attachments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "itinerary_analysis_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_activity: {
        Row: {
          activity_type: string
          created_at: string
          description: string
          id: string
          lead_id: string
          new_value: string | null
          old_value: string | null
          performed_by: string | null
        }
        ComputedFields: never
        Insert: {
          activity_type: string
          created_at?: string
          description: string
          id?: string
          lead_id: string
          new_value?: string | null
          old_value?: string | null
          performed_by?: string | null
        }
        Update: {
          activity_type?: string
          created_at?: string
          description?: string
          id?: string
          lead_id?: string
          new_value?: string | null
          old_value?: string | null
          performed_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lead_activity_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_attachments: {
        Row: {
          category: string
          file_name: string
          file_size: number | null
          id: string
          lead_id: string
          mime_type: string | null
          parsed_text_excerpt: string | null
          storage_path: string
          uploaded_at: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          category?: string
          file_name: string
          file_size?: number | null
          id?: string
          lead_id: string
          mime_type?: string | null
          parsed_text_excerpt?: string | null
          storage_path: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Update: {
          category?: string
          file_name?: string
          file_size?: number | null
          id?: string
          lead_id?: string
          mime_type?: string | null
          parsed_text_excerpt?: string | null
          storage_path?: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lead_attachments_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_deletions: {
        Row: {
          deleted_at: string
          deleted_by: string
          deletion_reason: string
          id: string
          lead_id: string
          lead_snapshot: NonNullable<Json>
          notes: string | null
        }
        ComputedFields: never
        Insert: {
          deleted_at?: string
          deleted_by: string
          deletion_reason: string
          id?: string
          lead_id: string
          lead_snapshot?: NonNullable<Json>
          notes?: string | null
        }
        Update: {
          deleted_at?: string
          deleted_by?: string
          deletion_reason?: string
          id?: string
          lead_id?: string
          lead_snapshot?: NonNullable<Json>
          notes?: string | null
        }
        Relationships: []
      }
      lead_notes: {
        Row: {
          created_at: string
          created_by: string
          id: string
          lead_id: string
          note_text: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          id?: string
          lead_id: string
          note_text: string
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          lead_id?: string
          note_text?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_notes_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_ops_copilot: {
        Row: {
          benchmark_price_position: string
          benchmark_summary_json: NonNullable<Json>
          best_pitch_angle: string | null
          blocking_missing_input_json: NonNullable<Json>
          call_talking_points_json: NonNullable<Json>
          conversion_probability_band: string
          decision_stage: string | null
          first_question_to_ask: string | null
          id: string
          immediate_next_action_json: NonNullable<Json>
          important_missing_items_json: NonNullable<Json>
          intent_confidence: string | null
          intent_explanation: string | null
          intent_score: number
          intent_summary_json: NonNullable<Json>
          lead_classification: string
          lead_id: string
          lead_mode: string | null
          lead_quality_score: number
          likely_customer_motive: string | null
          multi_itinerary_read_json: NonNullable<Json>
          next_best_action_json: NonNullable<Json>
          ops_copilot_version: string
          ops_summary: string | null
          outcome_learning_summary_json: NonNullable<Json>
          outcome_learning_version: string | null
          pitch_sequence_json: NonNullable<Json>
          product_fit_flags_json: NonNullable<Json>
          recommendation_summary: string | null
          recommended_pitch_angle: string | null
          recommended_products_json: NonNullable<Json>
          refreshed_at: string
          sankash_opportunity_json: NonNullable<Json>
          sankash_read: string | null
          similar_trip_summary_json: NonNullable<Json>
          source_likelihood_json: NonNullable<Json>
          suggested_alternative_destinations_json: NonNullable<Json>
          suggested_pitch_sequence_json: NonNullable<Json>
          top_recommendations_json: NonNullable<Json>
          travel_read: string | null
          traveler_trust_score: number
          unified_case_id: string
          urgency_score: number
          what_looks_wrong_json: NonNullable<Json>
          whatsapp_follow_up: string | null
          why_the_system_thinks_this_json: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          benchmark_price_position?: string
          benchmark_summary_json?: NonNullable<Json>
          best_pitch_angle?: string | null
          blocking_missing_input_json?: NonNullable<Json>
          call_talking_points_json?: NonNullable<Json>
          conversion_probability_band?: string
          decision_stage?: string | null
          first_question_to_ask?: string | null
          id?: string
          immediate_next_action_json?: NonNullable<Json>
          important_missing_items_json?: NonNullable<Json>
          intent_confidence?: string | null
          intent_explanation?: string | null
          intent_score?: number
          intent_summary_json?: NonNullable<Json>
          lead_classification?: string
          lead_id: string
          lead_mode?: string | null
          lead_quality_score?: number
          likely_customer_motive?: string | null
          multi_itinerary_read_json?: NonNullable<Json>
          next_best_action_json?: NonNullable<Json>
          ops_copilot_version?: string
          ops_summary?: string | null
          outcome_learning_summary_json?: NonNullable<Json>
          outcome_learning_version?: string | null
          pitch_sequence_json?: NonNullable<Json>
          product_fit_flags_json?: NonNullable<Json>
          recommendation_summary?: string | null
          recommended_pitch_angle?: string | null
          recommended_products_json?: NonNullable<Json>
          refreshed_at?: string
          sankash_opportunity_json?: NonNullable<Json>
          sankash_read?: string | null
          similar_trip_summary_json?: NonNullable<Json>
          source_likelihood_json?: NonNullable<Json>
          suggested_alternative_destinations_json?: NonNullable<Json>
          suggested_pitch_sequence_json?: NonNullable<Json>
          top_recommendations_json?: NonNullable<Json>
          travel_read?: string | null
          traveler_trust_score?: number
          unified_case_id: string
          urgency_score?: number
          what_looks_wrong_json?: NonNullable<Json>
          whatsapp_follow_up?: string | null
          why_the_system_thinks_this_json?: NonNullable<Json>
        }
        Update: {
          benchmark_price_position?: string
          benchmark_summary_json?: NonNullable<Json>
          best_pitch_angle?: string | null
          blocking_missing_input_json?: NonNullable<Json>
          call_talking_points_json?: NonNullable<Json>
          conversion_probability_band?: string
          decision_stage?: string | null
          first_question_to_ask?: string | null
          id?: string
          immediate_next_action_json?: NonNullable<Json>
          important_missing_items_json?: NonNullable<Json>
          intent_confidence?: string | null
          intent_explanation?: string | null
          intent_score?: number
          intent_summary_json?: NonNullable<Json>
          lead_classification?: string
          lead_id?: string
          lead_mode?: string | null
          lead_quality_score?: number
          likely_customer_motive?: string | null
          multi_itinerary_read_json?: NonNullable<Json>
          next_best_action_json?: NonNullable<Json>
          ops_copilot_version?: string
          ops_summary?: string | null
          outcome_learning_summary_json?: NonNullable<Json>
          outcome_learning_version?: string | null
          pitch_sequence_json?: NonNullable<Json>
          product_fit_flags_json?: NonNullable<Json>
          recommendation_summary?: string | null
          recommended_pitch_angle?: string | null
          recommended_products_json?: NonNullable<Json>
          refreshed_at?: string
          sankash_opportunity_json?: NonNullable<Json>
          sankash_read?: string | null
          similar_trip_summary_json?: NonNullable<Json>
          source_likelihood_json?: NonNullable<Json>
          suggested_alternative_destinations_json?: NonNullable<Json>
          suggested_pitch_sequence_json?: NonNullable<Json>
          top_recommendations_json?: NonNullable<Json>
          travel_read?: string | null
          traveler_trust_score?: number
          unified_case_id?: string
          urgency_score?: number
          what_looks_wrong_json?: NonNullable<Json>
          whatsapp_follow_up?: string | null
          why_the_system_thinks_this_json?: NonNullable<Json>
        }
        Relationships: []
      }
      lead_status_history: {
        Row: {
          changed_at: string
          changed_by: string
          id: string
          lead_id: string
          new_status: string
          old_status: string | null
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by: string
          id?: string
          lead_id: string
          new_status: string
          old_status?: string | null
        }
        Update: {
          changed_at?: string
          changed_by?: string
          id?: string
          lead_id?: string
          new_status?: string
          old_status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lead_status_history_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_trip_brains: {
        Row: {
          additional_destinations_json: NonNullable<Json>
          adults_count: number | null
          airline_names_json: NonNullable<Json>
          analysis_count: number
          attachment_count: number
          audience_type: string | null
          benchmark_engine_version: string
          benchmark_key: string | null
          benchmark_price_position: string
          benchmark_summary_json: NonNullable<Json>
          children_count: number | null
          conflicting_fields_json: NonNullable<Json>
          contact_present: boolean
          conversion_probability_band: string
          currency: string | null
          customer_conversion_json: NonNullable<Json>
          customer_name: string | null
          decision_flags_json: NonNullable<Json>
          decision_stage: string | null
          destination_city: string | null
          destination_country: string | null
          domestic_or_international: string | null
          duration_days: number | null
          duration_nights: number | null
          exclusions_text: string | null
          extracted_completeness_score: number | null
          extraction_warnings_json: NonNullable<Json>
          hotel_names_json: NonNullable<Json>
          id: string
          inclusions_text: string | null
          infants_count: number | null
          inspiration_capture_json: NonNullable<Json>
          intelligence_refreshed_at: string
          intent_confidence: string | null
          intent_explanation: string | null
          intent_score: number
          intent_signals_json: NonNullable<Json>
          latest_analysis_id: string | null
          latest_conversion_status: string | null
          lead_classification: string
          lead_id: string
          likely_customer_motive: string | null
          missing_fields_json: NonNullable<Json>
          multi_itinerary_summary_json: NonNullable<Json>
          multi_itinerary_type: string
          ops_copilot_version: string
          optional_missing_prompts_json: NonNullable<Json>
          outcome_learning_summary_json: NonNullable<Json>
          outcome_learning_version: string | null
          package_mode: string
          pain_signals_json: NonNullable<Json>
          parsing_confidence: string | null
          pleasure_signals_json: NonNullable<Json>
          price_per_person: number | null
          product_fit_flags_json: NonNullable<Json>
          recommendation_engine_json: NonNullable<Json>
          recommended_pitch_angle: string | null
          recommended_products_json: NonNullable<Json>
          sectors_json: NonNullable<Json>
          seller_questions_json: NonNullable<Json>
          similar_case_summary_json: NonNullable<Json>
          source_likelihood_json: NonNullable<Json>
          source_page: string | null
          source_profile_confidence: string | null
          source_profile_label: string | null
          suggested_alternative_destinations_json: NonNullable<Json>
          suggested_pitch_sequence_json: NonNullable<Json>
          top_recommendations_json: NonNullable<Json>
          total_price: number | null
          travel_agent_name: string | null
          travel_end_date: string | null
          travel_start_date: string | null
          traveler_intelligence_version: string
          traveler_output_json: NonNullable<Json>
          traveler_questions_json: NonNullable<Json>
          traveller_count_total: number | null
          unified_summary: string | null
          unlockable_modules_json: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          additional_destinations_json?: NonNullable<Json>
          adults_count?: number | null
          airline_names_json?: NonNullable<Json>
          analysis_count?: number
          attachment_count?: number
          audience_type?: string | null
          benchmark_engine_version?: string
          benchmark_key?: string | null
          benchmark_price_position?: string
          benchmark_summary_json?: NonNullable<Json>
          children_count?: number | null
          conflicting_fields_json?: NonNullable<Json>
          contact_present?: boolean
          conversion_probability_band?: string
          currency?: string | null
          customer_conversion_json?: NonNullable<Json>
          customer_name?: string | null
          decision_flags_json?: NonNullable<Json>
          decision_stage?: string | null
          destination_city?: string | null
          destination_country?: string | null
          domestic_or_international?: string | null
          duration_days?: number | null
          duration_nights?: number | null
          exclusions_text?: string | null
          extracted_completeness_score?: number | null
          extraction_warnings_json?: NonNullable<Json>
          hotel_names_json?: NonNullable<Json>
          id?: string
          inclusions_text?: string | null
          infants_count?: number | null
          inspiration_capture_json?: NonNullable<Json>
          intelligence_refreshed_at?: string
          intent_confidence?: string | null
          intent_explanation?: string | null
          intent_score?: number
          intent_signals_json?: NonNullable<Json>
          latest_analysis_id?: string | null
          latest_conversion_status?: string | null
          lead_classification?: string
          lead_id: string
          likely_customer_motive?: string | null
          missing_fields_json?: NonNullable<Json>
          multi_itinerary_summary_json?: NonNullable<Json>
          multi_itinerary_type?: string
          ops_copilot_version?: string
          optional_missing_prompts_json?: NonNullable<Json>
          outcome_learning_summary_json?: NonNullable<Json>
          outcome_learning_version?: string | null
          package_mode?: string
          pain_signals_json?: NonNullable<Json>
          parsing_confidence?: string | null
          pleasure_signals_json?: NonNullable<Json>
          price_per_person?: number | null
          product_fit_flags_json?: NonNullable<Json>
          recommendation_engine_json?: NonNullable<Json>
          recommended_pitch_angle?: string | null
          recommended_products_json?: NonNullable<Json>
          sectors_json?: NonNullable<Json>
          seller_questions_json?: NonNullable<Json>
          similar_case_summary_json?: NonNullable<Json>
          source_likelihood_json?: NonNullable<Json>
          source_page?: string | null
          source_profile_confidence?: string | null
          source_profile_label?: string | null
          suggested_alternative_destinations_json?: NonNullable<Json>
          suggested_pitch_sequence_json?: NonNullable<Json>
          top_recommendations_json?: NonNullable<Json>
          total_price?: number | null
          travel_agent_name?: string | null
          travel_end_date?: string | null
          travel_start_date?: string | null
          traveler_intelligence_version?: string
          traveler_output_json?: NonNullable<Json>
          traveler_questions_json?: NonNullable<Json>
          traveller_count_total?: number | null
          unified_summary?: string | null
          unlockable_modules_json?: NonNullable<Json>
        }
        Update: {
          additional_destinations_json?: NonNullable<Json>
          adults_count?: number | null
          airline_names_json?: NonNullable<Json>
          analysis_count?: number
          attachment_count?: number
          audience_type?: string | null
          benchmark_engine_version?: string
          benchmark_key?: string | null
          benchmark_price_position?: string
          benchmark_summary_json?: NonNullable<Json>
          children_count?: number | null
          conflicting_fields_json?: NonNullable<Json>
          contact_present?: boolean
          conversion_probability_band?: string
          currency?: string | null
          customer_conversion_json?: NonNullable<Json>
          customer_name?: string | null
          decision_flags_json?: NonNullable<Json>
          decision_stage?: string | null
          destination_city?: string | null
          destination_country?: string | null
          domestic_or_international?: string | null
          duration_days?: number | null
          duration_nights?: number | null
          exclusions_text?: string | null
          extracted_completeness_score?: number | null
          extraction_warnings_json?: NonNullable<Json>
          hotel_names_json?: NonNullable<Json>
          id?: string
          inclusions_text?: string | null
          infants_count?: number | null
          inspiration_capture_json?: NonNullable<Json>
          intelligence_refreshed_at?: string
          intent_confidence?: string | null
          intent_explanation?: string | null
          intent_score?: number
          intent_signals_json?: NonNullable<Json>
          latest_analysis_id?: string | null
          latest_conversion_status?: string | null
          lead_classification?: string
          lead_id?: string
          likely_customer_motive?: string | null
          missing_fields_json?: NonNullable<Json>
          multi_itinerary_summary_json?: NonNullable<Json>
          multi_itinerary_type?: string
          ops_copilot_version?: string
          optional_missing_prompts_json?: NonNullable<Json>
          outcome_learning_summary_json?: NonNullable<Json>
          outcome_learning_version?: string | null
          package_mode?: string
          pain_signals_json?: NonNullable<Json>
          parsing_confidence?: string | null
          pleasure_signals_json?: NonNullable<Json>
          price_per_person?: number | null
          product_fit_flags_json?: NonNullable<Json>
          recommendation_engine_json?: NonNullable<Json>
          recommended_pitch_angle?: string | null
          recommended_products_json?: NonNullable<Json>
          sectors_json?: NonNullable<Json>
          seller_questions_json?: NonNullable<Json>
          similar_case_summary_json?: NonNullable<Json>
          source_likelihood_json?: NonNullable<Json>
          source_page?: string | null
          source_profile_confidence?: string | null
          source_profile_label?: string | null
          suggested_alternative_destinations_json?: NonNullable<Json>
          suggested_pitch_sequence_json?: NonNullable<Json>
          top_recommendations_json?: NonNullable<Json>
          total_price?: number | null
          travel_agent_name?: string | null
          travel_end_date?: string | null
          travel_start_date?: string | null
          traveler_intelligence_version?: string
          traveler_output_json?: NonNullable<Json>
          traveler_questions_json?: NonNullable<Json>
          traveller_count_total?: number | null
          unified_summary?: string | null
          unlockable_modules_json?: NonNullable<Json>
        }
        Relationships: []
      }
      lead_trip_intent_signals: {
        Row: {
          audience_type: string | null
          browser_name: string | null
          contact_captured_at: string | null
          contact_present: boolean
          conversion_probability_band: string
          days_to_trip_start: number | null
          decision_stage: string | null
          device_type: string | null
          distinct_destination_count: number
          first_upload_at: string | null
          id: string
          intent_confidence: string | null
          intent_explanation: string | null
          intent_score: number
          latest_upload_at: string | null
          lead_id: string
          likely_customer_motive: string | null
          os_name: string | null
          page_types_json: NonNullable<Json>
          pages_visited_json: NonNullable<Json>
          quote_size_band: string
          raw_signal_snapshot_json: NonNullable<Json>
          recommended_pitch_angle: string | null
          referrer: string | null
          refreshed_at: string
          return_visit_count: number
          same_destination_repeat: boolean
          session_count: number
          source_page: string | null
          time_spent_before_upload_seconds: number | null
          total_public_page_views: number
          trip_size_band: string
          unified_case_id: string | null
          uploaded_multiple_itineraries: boolean
          utm_campaign: string | null
          utm_medium: string | null
          utm_source: string | null
          viewed_emi_page: boolean
          viewed_emi_section: boolean
          viewed_traveler_page: boolean
        }
        ComputedFields: never
        Insert: {
          audience_type?: string | null
          browser_name?: string | null
          contact_captured_at?: string | null
          contact_present?: boolean
          conversion_probability_band?: string
          days_to_trip_start?: number | null
          decision_stage?: string | null
          device_type?: string | null
          distinct_destination_count?: number
          first_upload_at?: string | null
          id?: string
          intent_confidence?: string | null
          intent_explanation?: string | null
          intent_score?: number
          latest_upload_at?: string | null
          lead_id: string
          likely_customer_motive?: string | null
          os_name?: string | null
          page_types_json?: NonNullable<Json>
          pages_visited_json?: NonNullable<Json>
          quote_size_band?: string
          raw_signal_snapshot_json?: NonNullable<Json>
          recommended_pitch_angle?: string | null
          referrer?: string | null
          refreshed_at?: string
          return_visit_count?: number
          same_destination_repeat?: boolean
          session_count?: number
          source_page?: string | null
          time_spent_before_upload_seconds?: number | null
          total_public_page_views?: number
          trip_size_band?: string
          unified_case_id?: string | null
          uploaded_multiple_itineraries?: boolean
          utm_campaign?: string | null
          utm_medium?: string | null
          utm_source?: string | null
          viewed_emi_page?: boolean
          viewed_emi_section?: boolean
          viewed_traveler_page?: boolean
        }
        Update: {
          audience_type?: string | null
          browser_name?: string | null
          contact_captured_at?: string | null
          contact_present?: boolean
          conversion_probability_band?: string
          days_to_trip_start?: number | null
          decision_stage?: string | null
          device_type?: string | null
          distinct_destination_count?: number
          first_upload_at?: string | null
          id?: string
          intent_confidence?: string | null
          intent_explanation?: string | null
          intent_score?: number
          latest_upload_at?: string | null
          lead_id?: string
          likely_customer_motive?: string | null
          os_name?: string | null
          page_types_json?: NonNullable<Json>
          pages_visited_json?: NonNullable<Json>
          quote_size_band?: string
          raw_signal_snapshot_json?: NonNullable<Json>
          recommended_pitch_angle?: string | null
          referrer?: string | null
          refreshed_at?: string
          return_visit_count?: number
          same_destination_repeat?: boolean
          session_count?: number
          source_page?: string | null
          time_spent_before_upload_seconds?: number | null
          total_public_page_views?: number
          trip_size_band?: string
          unified_case_id?: string | null
          uploaded_multiple_itineraries?: boolean
          utm_campaign?: string | null
          utm_medium?: string | null
          utm_source?: string | null
          viewed_emi_page?: boolean
          viewed_emi_section?: boolean
          viewed_traveler_page?: boolean
        }
        Relationships: []
      }
      lead_trip_outcomes: {
        Row: {
          active_for_learning: boolean
          benchmark_confidence_weight: number
          booked_amount: number | null
          contact_captured_at: string | null
          conversion_date: string | null
          conversion_probability_band_at_outcome: string | null
          conversion_status: string
          destination_city: string | null
          destination_country: string | null
          domestic_or_international: string | null
          explanation: string | null
          first_upload_at: string | null
          id: string
          intent_score_at_outcome: number
          itinerary_count: number
          last_synced_at: string
          lead_classification_at_outcome: string | null
          lead_id: string
          learning_weight: number
          loan_amount: number | null
          multi_itinerary_type: string | null
          originally_anonymous: boolean
          outcome_learning_version: string | null
          owner_user_id: string | null
          pitch_angle_that_worked: string | null
          product_converted_json: NonNullable<Json>
          product_fit_snapshot_json: NonNullable<Json>
          quote_amount_at_outcome: number | null
          recommendation_outputs_json: NonNullable<Json>
          source_page: string | null
          source_profile_label: string | null
          source_type: string | null
          time_from_contact_capture_to_conversion_hours: number | null
          time_from_first_upload_to_conversion_hours: number | null
          traveler_profile_json: NonNullable<Json>
          unified_case_id: string | null
          upload_count: number
        }
        ComputedFields: never
        Insert: {
          active_for_learning?: boolean
          benchmark_confidence_weight?: number
          booked_amount?: number | null
          contact_captured_at?: string | null
          conversion_date?: string | null
          conversion_probability_band_at_outcome?: string | null
          conversion_status?: string
          destination_city?: string | null
          destination_country?: string | null
          domestic_or_international?: string | null
          explanation?: string | null
          first_upload_at?: string | null
          id?: string
          intent_score_at_outcome?: number
          itinerary_count?: number
          last_synced_at?: string
          lead_classification_at_outcome?: string | null
          lead_id: string
          learning_weight?: number
          loan_amount?: number | null
          multi_itinerary_type?: string | null
          originally_anonymous?: boolean
          outcome_learning_version?: string | null
          owner_user_id?: string | null
          pitch_angle_that_worked?: string | null
          product_converted_json?: NonNullable<Json>
          product_fit_snapshot_json?: NonNullable<Json>
          quote_amount_at_outcome?: number | null
          recommendation_outputs_json?: NonNullable<Json>
          source_page?: string | null
          source_profile_label?: string | null
          source_type?: string | null
          time_from_contact_capture_to_conversion_hours?: number | null
          time_from_first_upload_to_conversion_hours?: number | null
          traveler_profile_json?: NonNullable<Json>
          unified_case_id?: string | null
          upload_count?: number
        }
        Update: {
          active_for_learning?: boolean
          benchmark_confidence_weight?: number
          booked_amount?: number | null
          contact_captured_at?: string | null
          conversion_date?: string | null
          conversion_probability_band_at_outcome?: string | null
          conversion_status?: string
          destination_city?: string | null
          destination_country?: string | null
          domestic_or_international?: string | null
          explanation?: string | null
          first_upload_at?: string | null
          id?: string
          intent_score_at_outcome?: number
          itinerary_count?: number
          last_synced_at?: string
          lead_classification_at_outcome?: string | null
          lead_id?: string
          learning_weight?: number
          loan_amount?: number | null
          multi_itinerary_type?: string | null
          originally_anonymous?: boolean
          outcome_learning_version?: string | null
          owner_user_id?: string | null
          pitch_angle_that_worked?: string | null
          product_converted_json?: NonNullable<Json>
          product_fit_snapshot_json?: NonNullable<Json>
          quote_amount_at_outcome?: number | null
          recommendation_outputs_json?: NonNullable<Json>
          source_page?: string | null
          source_profile_label?: string | null
          source_type?: string | null
          time_from_contact_capture_to_conversion_hours?: number | null
          time_from_first_upload_to_conversion_hours?: number | null
          traveler_profile_json?: NonNullable<Json>
          unified_case_id?: string | null
          upload_count?: number
        }
        Relationships: []
      }
      leads: {
        Row: {
          assigned_to: string | null
          audience_type: Database["public"]["Enums"]["audience_type"] | null
          city: string | null
          closed_at: string | null
          company_name: string | null
          created_at: string
          destination_type: string | null
          detected_trip_type: string | null
          email: string | null
          emi_flag: boolean | null
          emi_tenure: string | null
          estimated_savings_amount: number | null
          estimated_savings_percent: number | null
          full_name: string
          id: string
          import_batch_id: string | null
          insurance_flag: boolean | null
          last_contacted_at: string | null
          lead_source_page: string | null
          lead_source_type:
            | Database["public"]["Enums"]["lead_source_type"]
            | null
          message: string | null
          metadata_json: Json | null
          mobile_number: string | null
          next_follow_up_at: string | null
          notes: string | null
          outcome: Database["public"]["Enums"]["lead_outcome"]
          pg_flag: boolean | null
          priority: Database["public"]["Enums"]["lead_priority"] | null
          quote_amount: number | null
          quote_file_name: string | null
          quote_file_url: string | null
          quote_validation_status: string | null
          stage: Database["public"]["Enums"]["lead_stage"] | null
          status: Database["public"]["Enums"]["lead_status"]
          updated_at: string
          website_url: string | null
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          audience_type?: Database["public"]["Enums"]["audience_type"] | null
          city?: string | null
          closed_at?: string | null
          company_name?: string | null
          created_at?: string
          destination_type?: string | null
          detected_trip_type?: string | null
          email?: string | null
          emi_flag?: boolean | null
          emi_tenure?: string | null
          estimated_savings_amount?: number | null
          estimated_savings_percent?: number | null
          full_name: string
          id?: string
          import_batch_id?: string | null
          insurance_flag?: boolean | null
          last_contacted_at?: string | null
          lead_source_page?: string | null
          lead_source_type?:
            | Database["public"]["Enums"]["lead_source_type"]
            | null
          message?: string | null
          metadata_json?: Json | null
          mobile_number?: string | null
          next_follow_up_at?: string | null
          notes?: string | null
          outcome?: Database["public"]["Enums"]["lead_outcome"]
          pg_flag?: boolean | null
          priority?: Database["public"]["Enums"]["lead_priority"] | null
          quote_amount?: number | null
          quote_file_name?: string | null
          quote_file_url?: string | null
          quote_validation_status?: string | null
          stage?: Database["public"]["Enums"]["lead_stage"] | null
          status?: Database["public"]["Enums"]["lead_status"]
          updated_at?: string
          website_url?: string | null
        }
        Update: {
          assigned_to?: string | null
          audience_type?: Database["public"]["Enums"]["audience_type"] | null
          city?: string | null
          closed_at?: string | null
          company_name?: string | null
          created_at?: string
          destination_type?: string | null
          detected_trip_type?: string | null
          email?: string | null
          emi_flag?: boolean | null
          emi_tenure?: string | null
          estimated_savings_amount?: number | null
          estimated_savings_percent?: number | null
          full_name?: string
          id?: string
          import_batch_id?: string | null
          insurance_flag?: boolean | null
          last_contacted_at?: string | null
          lead_source_page?: string | null
          lead_source_type?:
            | Database["public"]["Enums"]["lead_source_type"]
            | null
          message?: string | null
          metadata_json?: Json | null
          mobile_number?: string | null
          next_follow_up_at?: string | null
          notes?: string | null
          outcome?: Database["public"]["Enums"]["lead_outcome"]
          pg_flag?: boolean | null
          priority?: Database["public"]["Enums"]["lead_priority"] | null
          quote_amount?: number | null
          quote_file_name?: string | null
          quote_file_url?: string | null
          quote_validation_status?: string | null
          stage?: Database["public"]["Enums"]["lead_stage"] | null
          status?: Database["public"]["Enums"]["lead_status"]
          updated_at?: string
          website_url?: string | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          full_name: string
          id: string
          status: string
          supervisor_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          full_name: string
          id?: string
          status?: string
          supervisor_id?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          full_name?: string
          id?: string
          status?: string
          supervisor_id?: string | null
          user_id?: string
        }
        Relationships: []
      }
      trip_destination_benchmarks: {
        Row: {
          avg_total_price: number | null
          benchmark_key: string
          common_exclusions_json: NonNullable<Json>
          common_hotels_json: NonNullable<Json>
          common_inclusions_json: NonNullable<Json>
          destination_city: string | null
          destination_country: string | null
          domestic_or_international: string | null
          duration_bucket: string | null
          id: string
          max_total_price: number | null
          median_total_price: number | null
          min_total_price: number | null
          package_mode: string | null
          product_fit_summary_json: NonNullable<Json>
          rebuilt_at: string
          sample_count: number
          traveler_bucket: string | null
          weighted_sample_score: number | null
        }
        ComputedFields: never
        Insert: {
          avg_total_price?: number | null
          benchmark_key: string
          common_exclusions_json?: NonNullable<Json>
          common_hotels_json?: NonNullable<Json>
          common_inclusions_json?: NonNullable<Json>
          destination_city?: string | null
          destination_country?: string | null
          domestic_or_international?: string | null
          duration_bucket?: string | null
          id?: string
          max_total_price?: number | null
          median_total_price?: number | null
          min_total_price?: number | null
          package_mode?: string | null
          product_fit_summary_json?: NonNullable<Json>
          rebuilt_at?: string
          sample_count?: number
          traveler_bucket?: string | null
          weighted_sample_score?: number | null
        }
        Update: {
          avg_total_price?: number | null
          benchmark_key?: string
          common_exclusions_json?: NonNullable<Json>
          common_hotels_json?: NonNullable<Json>
          common_inclusions_json?: NonNullable<Json>
          destination_city?: string | null
          destination_country?: string | null
          domestic_or_international?: string | null
          duration_bucket?: string | null
          id?: string
          max_total_price?: number | null
          median_total_price?: number | null
          min_total_price?: number | null
          package_mode?: string | null
          product_fit_summary_json?: NonNullable<Json>
          rebuilt_at?: string
          sample_count?: number
          traveler_bucket?: string | null
          weighted_sample_score?: number | null
        }
        Relationships: []
      }
      trip_destination_outcome_benchmarks: {
        Row: {
          anonymous_origin_win_rate: number | null
          benchmark_confidence_score: number | null
          benchmark_key: string
          common_converted_products_json: NonNullable<Json>
          common_winning_pitch_angles_json: NonNullable<Json>
          conversion_rate_weighted: number | null
          guidance_summary: string | null
          id: string
          lost_case_count: number
          partial_case_count: number
          pending_case_count: number
          rebuilt_at: string
          sample_count: number
          won_case_count: number
        }
        ComputedFields: never
        Insert: {
          anonymous_origin_win_rate?: number | null
          benchmark_confidence_score?: number | null
          benchmark_key: string
          common_converted_products_json?: NonNullable<Json>
          common_winning_pitch_angles_json?: NonNullable<Json>
          conversion_rate_weighted?: number | null
          guidance_summary?: string | null
          id?: string
          lost_case_count?: number
          partial_case_count?: number
          pending_case_count?: number
          rebuilt_at?: string
          sample_count?: number
          won_case_count?: number
        }
        Update: {
          anonymous_origin_win_rate?: number | null
          benchmark_confidence_score?: number | null
          benchmark_key?: string
          common_converted_products_json?: NonNullable<Json>
          common_winning_pitch_angles_json?: NonNullable<Json>
          conversion_rate_weighted?: number | null
          guidance_summary?: string | null
          id?: string
          lost_case_count?: number
          partial_case_count?: number
          pending_case_count?: number
          rebuilt_at?: string
          sample_count?: number
          won_case_count?: number
        }
        Relationships: []
      }
      trip_hotel_frequency: {
        Row: {
          avg_total_price: number | null
          destination_city: string | null
          destination_country: string | null
          domestic_or_international: string | null
          frequency_count: number
          hotel_name: string
          id: string
          rebuilt_at: string
        }
        ComputedFields: never
        Insert: {
          avg_total_price?: number | null
          destination_city?: string | null
          destination_country?: string | null
          domestic_or_international?: string | null
          frequency_count?: number
          hotel_name: string
          id?: string
          rebuilt_at?: string
        }
        Update: {
          avg_total_price?: number | null
          destination_city?: string | null
          destination_country?: string | null
          domestic_or_international?: string | null
          frequency_count?: number
          hotel_name?: string
          id?: string
          rebuilt_at?: string
        }
        Relationships: []
      }
      trip_intelligence_refresh_queue: {
        Row: {
          attempts: number
          due_at: string
          id: string
          last_error: string | null
          lead_id: string
          processed_at: string | null
          reason: string | null
          requested_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          due_at?: string
          id?: string
          last_error?: string | null
          lead_id: string
          processed_at?: string | null
          reason?: string | null
          requested_at?: string
          status?: string
        }
        Update: {
          attempts?: number
          due_at?: string
          id?: string
          last_error?: string | null
          lead_id?: string
          processed_at?: string | null
          reason?: string | null
          requested_at?: string
          status?: string
        }
        Relationships: []
      }
      trip_market_memory: {
        Row: {
          active_for_benchmark: boolean
          adults_count: number | null
          airline_names_json: NonNullable<Json>
          audience_type: string | null
          benchmark_engine_version: string | null
          benchmark_key: string | null
          benchmark_price_position: string
          benchmark_signal_weight: number
          children_count: number | null
          contact_present: boolean
          conversion_probability_band: string
          currency: string | null
          customer_conversion_json: NonNullable<Json>
          decision_stage: string | null
          destination_city: string | null
          destination_country: string | null
          domestic_or_international: string | null
          duration_days: number | null
          duration_nights: number | null
          exclusions_tags_json: NonNullable<Json>
          extracted_completeness_score: number | null
          hotel_names_json: NonNullable<Json>
          id: string
          inclusions_tags_json: NonNullable<Json>
          infants_count: number | null
          inspiration_capture_json: NonNullable<Json>
          itinerary_archetype: string | null
          last_seen_at: string
          latest_conversion_status: string | null
          lead_classification: string
          lead_id: string
          learning_signal_class: string | null
          learning_weight: number
          likely_customer_motive: string | null
          missing_fields_json: NonNullable<Json>
          multi_itinerary_type: string
          optional_missing_prompts_json: NonNullable<Json>
          outcome: string
          outcome_feedback_json: NonNullable<Json>
          outcome_learning_version: string | null
          package_mode: string
          pain_signals_json: NonNullable<Json>
          parsing_confidence: string | null
          pleasure_signals_json: NonNullable<Json>
          price_per_person: number | null
          product_fit_flags_json: NonNullable<Json>
          recommendation_engine_json: NonNullable<Json>
          recommendation_summary: string | null
          recommended_pitch_angle: string | null
          sectors_json: NonNullable<Json>
          source_likelihood_json: NonNullable<Json>
          source_page: string | null
          source_profile_confidence: string | null
          source_profile_label: string | null
          total_price: number | null
          travel_end_date: string | null
          travel_start_date: string | null
          traveler_count_total: number | null
          traveller_count_total: number | null
          unified_case_id: string
        }
        ComputedFields: never
        Insert: {
          active_for_benchmark?: boolean
          adults_count?: number | null
          airline_names_json?: NonNullable<Json>
          audience_type?: string | null
          benchmark_engine_version?: string | null
          benchmark_key?: string | null
          benchmark_price_position?: string
          benchmark_signal_weight?: number
          children_count?: number | null
          contact_present?: boolean
          conversion_probability_band?: string
          currency?: string | null
          customer_conversion_json?: NonNullable<Json>
          decision_stage?: string | null
          destination_city?: string | null
          destination_country?: string | null
          domestic_or_international?: string | null
          duration_days?: number | null
          duration_nights?: number | null
          exclusions_tags_json?: NonNullable<Json>
          extracted_completeness_score?: number | null
          hotel_names_json?: NonNullable<Json>
          id?: string
          inclusions_tags_json?: NonNullable<Json>
          infants_count?: number | null
          inspiration_capture_json?: NonNullable<Json>
          itinerary_archetype?: string | null
          last_seen_at?: string
          latest_conversion_status?: string | null
          lead_classification?: string
          lead_id: string
          learning_signal_class?: string | null
          learning_weight?: number
          likely_customer_motive?: string | null
          missing_fields_json?: NonNullable<Json>
          multi_itinerary_type?: string
          optional_missing_prompts_json?: NonNullable<Json>
          outcome?: string
          outcome_feedback_json?: NonNullable<Json>
          outcome_learning_version?: string | null
          package_mode?: string
          pain_signals_json?: NonNullable<Json>
          parsing_confidence?: string | null
          pleasure_signals_json?: NonNullable<Json>
          price_per_person?: number | null
          product_fit_flags_json?: NonNullable<Json>
          recommendation_engine_json?: NonNullable<Json>
          recommendation_summary?: string | null
          recommended_pitch_angle?: string | null
          sectors_json?: NonNullable<Json>
          source_likelihood_json?: NonNullable<Json>
          source_page?: string | null
          source_profile_confidence?: string | null
          source_profile_label?: string | null
          total_price?: number | null
          travel_end_date?: string | null
          travel_start_date?: string | null
          traveler_count_total?: number | null
          traveller_count_total?: number | null
          unified_case_id: string
        }
        Update: {
          active_for_benchmark?: boolean
          adults_count?: number | null
          airline_names_json?: NonNullable<Json>
          audience_type?: string | null
          benchmark_engine_version?: string | null
          benchmark_key?: string | null
          benchmark_price_position?: string
          benchmark_signal_weight?: number
          children_count?: number | null
          contact_present?: boolean
          conversion_probability_band?: string
          currency?: string | null
          customer_conversion_json?: NonNullable<Json>
          decision_stage?: string | null
          destination_city?: string | null
          destination_country?: string | null
          domestic_or_international?: string | null
          duration_days?: number | null
          duration_nights?: number | null
          exclusions_tags_json?: NonNullable<Json>
          extracted_completeness_score?: number | null
          hotel_names_json?: NonNullable<Json>
          id?: string
          inclusions_tags_json?: NonNullable<Json>
          infants_count?: number | null
          inspiration_capture_json?: NonNullable<Json>
          itinerary_archetype?: string | null
          last_seen_at?: string
          latest_conversion_status?: string | null
          lead_classification?: string
          lead_id?: string
          learning_signal_class?: string | null
          learning_weight?: number
          likely_customer_motive?: string | null
          missing_fields_json?: NonNullable<Json>
          multi_itinerary_type?: string
          optional_missing_prompts_json?: NonNullable<Json>
          outcome?: string
          outcome_feedback_json?: NonNullable<Json>
          outcome_learning_version?: string | null
          package_mode?: string
          pain_signals_json?: NonNullable<Json>
          parsing_confidence?: string | null
          pleasure_signals_json?: NonNullable<Json>
          price_per_person?: number | null
          product_fit_flags_json?: NonNullable<Json>
          recommendation_engine_json?: NonNullable<Json>
          recommendation_summary?: string | null
          recommended_pitch_angle?: string | null
          sectors_json?: NonNullable<Json>
          source_likelihood_json?: NonNullable<Json>
          source_page?: string | null
          source_profile_confidence?: string | null
          source_profile_label?: string | null
          total_price?: number | null
          travel_end_date?: string | null
          travel_start_date?: string | null
          traveler_count_total?: number | null
          traveller_count_total?: number | null
          unified_case_id?: string
        }
        Relationships: []
      }
      trip_outcome_learning_queue: {
        Row: {
          attempts: number
          due_at: string
          id: string
          last_error: string | null
          lead_id: string
          payload_json: NonNullable<Json>
          processed_at: string | null
          reason: string | null
          requested_at: string
          status: string
          unified_case_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          due_at?: string
          id?: string
          last_error?: string | null
          lead_id: string
          payload_json?: NonNullable<Json>
          processed_at?: string | null
          reason?: string | null
          requested_at?: string
          status?: string
          unified_case_id?: string | null
        }
        Update: {
          attempts?: number
          due_at?: string
          id?: string
          last_error?: string | null
          lead_id?: string
          payload_json?: NonNullable<Json>
          processed_at?: string | null
          reason?: string | null
          requested_at?: string
          status?: string
          unified_case_id?: string | null
        }
        Relationships: []
      }
      trip_pitch_outcome_memory: {
        Row: {
          anonymous_origin_win_rate: number | null
          common_products_json: NonNullable<Json>
          domestic_or_international: string
          id: string
          lost_count: number
          multi_itinerary_type: string
          partial_case_count: number
          pitch_angle: string
          rebuilt_at: string
          sample_count: number
          win_rate: number | null
          won_count: number
        }
        ComputedFields: never
        Insert: {
          anonymous_origin_win_rate?: number | null
          common_products_json?: NonNullable<Json>
          domestic_or_international?: string
          id?: string
          lost_count?: number
          multi_itinerary_type?: string
          partial_case_count?: number
          pitch_angle: string
          rebuilt_at?: string
          sample_count?: number
          win_rate?: number | null
          won_count?: number
        }
        Update: {
          anonymous_origin_win_rate?: number | null
          common_products_json?: NonNullable<Json>
          domestic_or_international?: string
          id?: string
          lost_count?: number
          multi_itinerary_type?: string
          partial_case_count?: number
          pitch_angle?: string
          rebuilt_at?: string
          sample_count?: number
          win_rate?: number | null
          won_count?: number
        }
        Relationships: []
      }
      trip_post_analysis_enrichment_queue: {
        Row: {
          attempts: number
          due_at: string
          enrichment_type: string | null
          id: string
          last_error: string | null
          lead_id: string
          payload_json: NonNullable<Json>
          processed_at: string | null
          reason: string | null
          requested_at: string
          status: string
          unified_case_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          due_at?: string
          enrichment_type?: string | null
          id?: string
          last_error?: string | null
          lead_id: string
          payload_json?: NonNullable<Json>
          processed_at?: string | null
          reason?: string | null
          requested_at?: string
          status?: string
          unified_case_id?: string | null
        }
        Update: {
          attempts?: number
          due_at?: string
          enrichment_type?: string | null
          id?: string
          last_error?: string | null
          lead_id?: string
          payload_json?: NonNullable<Json>
          processed_at?: string | null
          reason?: string | null
          requested_at?: string
          status?: string
          unified_case_id?: string | null
        }
        Relationships: []
      }
      trip_product_outcome_memory: {
        Row: {
          avg_booked_amount: number | null
          avg_loan_amount: number | null
          common_pitch_angles_json: NonNullable<Json>
          domestic_or_international: string
          id: string
          lost_count: number
          package_mode: string
          partial_case_count: number
          product_code: string
          rebuilt_at: string
          sample_count: number
          win_rate: number | null
          won_count: number
        }
        ComputedFields: never
        Insert: {
          avg_booked_amount?: number | null
          avg_loan_amount?: number | null
          common_pitch_angles_json?: NonNullable<Json>
          domestic_or_international?: string
          id?: string
          lost_count?: number
          package_mode?: string
          partial_case_count?: number
          product_code: string
          rebuilt_at?: string
          sample_count?: number
          win_rate?: number | null
          won_count?: number
        }
        Update: {
          avg_booked_amount?: number | null
          avg_loan_amount?: number | null
          common_pitch_angles_json?: NonNullable<Json>
          domestic_or_international?: string
          id?: string
          lost_count?: number
          package_mode?: string
          partial_case_count?: number
          product_code?: string
          rebuilt_at?: string
          sample_count?: number
          win_rate?: number | null
          won_count?: number
        }
        Relationships: []
      }
      trip_similar_cases: {
        Row: {
          id: string
          rebuilt_at: string
          similar_case_id: string
          similarity_reasons_json: NonNullable<Json>
          similarity_score: number
          unified_case_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          rebuilt_at?: string
          similar_case_id: string
          similarity_reasons_json?: NonNullable<Json>
          similarity_score?: number
          unified_case_id: string
        }
        Update: {
          id?: string
          rebuilt_at?: string
          similar_case_id?: string
          similarity_reasons_json?: NonNullable<Json>
          similarity_score?: number
          unified_case_id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      work_alerts: {
        Row: {
          audience: string
          body: string
          case_id: string | null
          created_at: string
          dedupe_key: string
          id: string
          kind: string
          read_at: string | null
          recipient_id: string
        }
        ComputedFields: never
        Insert: {
          audience: string
          body: string
          case_id?: string | null
          created_at?: string
          dedupe_key: string
          id?: string
          kind: string
          read_at?: string | null
          recipient_id: string
        }
        Update: {
          audience?: string
          body?: string
          case_id?: string | null
          created_at?: string
          dedupe_key?: string
          id?: string
          kind?: string
          read_at?: string | null
          recipient_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "work_alerts_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "work_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_alerts_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "work_scoped_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      work_cases: {
        Row: {
          ambiguity_note: string | null
          ambiguous: boolean
          attempts: number
          channels: string[]
          classification: string
          coverage_gap: boolean
          created_at: string
          departure_at: string | null
          display_name: string
          escalation_level: number
          escalation_reason: string | null
          evidence_refs: string[]
          first_human_response_at: string | null
          first_response_due_at: string | null
          has_email: boolean
          has_phone: boolean
          hello_channel_id: number | null
          historic: boolean
          id: string
          in_scope: boolean | null
          intent: string
          last_inbound_at: string | null
          lead_id: string | null
          management_due_at: string | null
          merged_into: string | null
          milestones: string[]
          next_action: string
          next_action_due_at: string | null
          origin: string
          origin_hint: string | null
          out_of_hours: boolean
          owner_id: string | null
          phone_tail: string | null
          promised_at: string | null
          queue: string
          reason: string
          received_at: string
          reference: string
          resolution_kind: string | null
          resolution_ref: string | null
          resolved_at: string | null
          sales_suppressed: boolean
          source_key: string | null
          state: string
          summary: string | null
          summary_event_count: number
          summary_source: string | null
          supervisor_due_at: string | null
          thread_keys: string[]
          tier: string
          updated_at: string
          website_handoff: boolean
        }
        ComputedFields: never
        Insert: {
          ambiguity_note?: string | null
          ambiguous?: boolean
          attempts?: number
          channels?: string[]
          classification?: string
          coverage_gap?: boolean
          created_at?: string
          departure_at?: string | null
          display_name?: string
          escalation_level?: number
          escalation_reason?: string | null
          evidence_refs?: string[]
          first_human_response_at?: string | null
          first_response_due_at?: string | null
          has_email?: boolean
          has_phone?: boolean
          hello_channel_id?: number | null
          historic?: boolean
          id?: string
          in_scope?: never
          intent?: string
          last_inbound_at?: string | null
          lead_id?: string | null
          management_due_at?: string | null
          merged_into?: string | null
          milestones?: string[]
          next_action?: string
          next_action_due_at?: string | null
          origin: string
          origin_hint?: string | null
          out_of_hours?: boolean
          owner_id?: string | null
          phone_tail?: string | null
          promised_at?: string | null
          queue?: string
          reason?: string
          received_at?: string
          reference?: string
          resolution_kind?: string | null
          resolution_ref?: string | null
          resolved_at?: string | null
          sales_suppressed?: boolean
          source_key?: string | null
          state?: string
          summary?: string | null
          summary_event_count?: number
          summary_source?: string | null
          supervisor_due_at?: string | null
          thread_keys?: string[]
          tier?: string
          updated_at?: string
          website_handoff?: boolean
        }
        Update: {
          ambiguity_note?: string | null
          ambiguous?: boolean
          attempts?: number
          channels?: string[]
          classification?: string
          coverage_gap?: boolean
          created_at?: string
          departure_at?: string | null
          display_name?: string
          escalation_level?: number
          escalation_reason?: string | null
          evidence_refs?: string[]
          first_human_response_at?: string | null
          first_response_due_at?: string | null
          has_email?: boolean
          has_phone?: boolean
          hello_channel_id?: number | null
          historic?: boolean
          id?: string
          in_scope?: never
          intent?: string
          last_inbound_at?: string | null
          lead_id?: string | null
          management_due_at?: string | null
          merged_into?: string | null
          milestones?: string[]
          next_action?: string
          next_action_due_at?: string | null
          origin?: string
          origin_hint?: string | null
          out_of_hours?: boolean
          owner_id?: string | null
          phone_tail?: string | null
          promised_at?: string | null
          queue?: string
          reason?: string
          received_at?: string
          reference?: string
          resolution_kind?: string | null
          resolution_ref?: string | null
          resolved_at?: string | null
          sales_suppressed?: boolean
          source_key?: string | null
          state?: string
          summary?: string | null
          summary_event_count?: number
          summary_source?: string | null
          supervisor_due_at?: string | null
          thread_keys?: string[]
          tier?: string
          updated_at?: string
          website_handoff?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "work_cases_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_cases_merged_into_fkey"
            columns: ["merged_into"]
            isOneToOne: false
            referencedRelation: "work_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_cases_merged_into_fkey"
            columns: ["merged_into"]
            isOneToOne: false
            referencedRelation: "work_scoped_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      work_claims_staff: {
        Row: {
          granted_at: string
          granted_by: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          granted_at?: string
          granted_by?: string | null
          user_id: string
        }
        Update: {
          granted_at?: string
          granted_by?: string | null
          user_id?: string
        }
        Relationships: []
      }
      work_commitments: {
        Row: {
          case_id: string
          created_at: string
          created_by: string | null
          due_at: string
          escalated_at: string | null
          id: string
          missed_at: string | null
          reminded_at: string | null
          source: string
          state: string
          text: string
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          created_by?: string | null
          due_at: string
          escalated_at?: string | null
          id?: string
          missed_at?: string | null
          reminded_at?: string | null
          source?: string
          state?: string
          text: string
          verified_at?: string | null
        }
        Update: {
          case_id?: string
          created_at?: string
          created_by?: string | null
          due_at?: string
          escalated_at?: string | null
          id?: string
          missed_at?: string | null
          reminded_at?: string | null
          source?: string
          state?: string
          text?: string
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "work_commitments_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "work_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_commitments_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "work_scoped_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      work_contacts: {
        Row: {
          case_id: string
          contact_key: string
          email: string | null
          phone: string | null
        }
        ComputedFields: never
        Insert: {
          case_id: string
          contact_key: string
          email?: string | null
          phone?: string | null
        }
        Update: {
          case_id?: string
          contact_key?: string
          email?: string | null
          phone?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "work_contacts_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: true
            referencedRelation: "work_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_contacts_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: true
            referencedRelation: "work_scoped_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      work_demo_owner: {
        Row: {
          email: string
          id: boolean
        }
        ComputedFields: never
        Insert: {
          email: string
          id?: boolean
        }
        Update: {
          email?: string
          id?: boolean
        }
        Relationships: []
      }
      work_events: {
        Row: {
          actor: string
          case_id: string | null
          excluded_reason: string | null
          id: string
          kind: string
          meta: NonNullable<Json>
          occurred_at: string
          recorded_at: string
          snippet: string | null
          source: string
          source_event_id: string
          staff_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor: string
          case_id?: string | null
          excluded_reason?: string | null
          id?: string
          kind: string
          meta?: NonNullable<Json>
          occurred_at: string
          recorded_at?: string
          snippet?: string | null
          source: string
          source_event_id: string
          staff_id?: string | null
        }
        Update: {
          actor?: string
          case_id?: string | null
          excluded_reason?: string | null
          id?: string
          kind?: string
          meta?: NonNullable<Json>
          occurred_at?: string
          recorded_at?: string
          snippet?: string | null
          source?: string
          source_event_id?: string
          staff_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "work_events_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "work_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_events_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "work_scoped_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      work_lease: {
        Row: {
          id: boolean
          token: string | null
          until_at: string | null
        }
        ComputedFields: never
        Insert: {
          id?: boolean
          token?: string | null
          until_at?: string | null
        }
        Update: {
          id?: boolean
          token?: string | null
          until_at?: string | null
        }
        Relationships: []
      }
      work_links: {
        Row: {
          case_id: string
          key_hash: string
          kind: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          key_hash: string
          kind: string
        }
        Update: {
          case_id?: string
          key_hash?: string
          kind?: string
        }
        Relationships: [
          {
            foreignKeyName: "work_links_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "work_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_links_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "work_scoped_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      work_settings: {
        Row: {
          ai_enabled: boolean
          claims_activated_at: string | null
          id: boolean
          sla: NonNullable<Json>
          timezone: string
          updated_at: string
          work_days: number[]
          work_end: string
          work_start: string
          workers_enabled: boolean
        }
        ComputedFields: never
        Insert: {
          ai_enabled?: boolean
          claims_activated_at?: string | null
          id?: boolean
          sla?: NonNullable<Json>
          timezone?: string
          updated_at?: string
          work_days?: number[]
          work_end?: string
          work_start?: string
          workers_enabled?: boolean
        }
        Update: {
          ai_enabled?: boolean
          claims_activated_at?: string | null
          id?: boolean
          sla?: NonNullable<Json>
          timezone?: string
          updated_at?: string
          work_days?: number[]
          work_end?: string
          work_start?: string
          workers_enabled?: boolean
        }
        Relationships: []
      }
      work_sources: {
        Row: {
          activation_at: string | null
          address: string | null
          connected: boolean
          enabled: boolean
          gap_from: string | null
          inbound_coverage: string
          key: string
          kind: string
          label: string
          last_attempt_at: string | null
          last_error: string | null
          last_good_sync_at: string | null
          reply_coverage: string
          sync_cursor: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          activation_at?: string | null
          address?: string | null
          connected?: boolean
          enabled?: boolean
          gap_from?: string | null
          inbound_coverage?: string
          key: string
          kind: string
          label: string
          last_attempt_at?: string | null
          last_error?: string | null
          last_good_sync_at?: string | null
          reply_coverage?: string
          sync_cursor?: string | null
          updated_at?: string
        }
        Update: {
          activation_at?: string | null
          address?: string | null
          connected?: boolean
          enabled?: boolean
          gap_from?: string | null
          inbound_coverage?: string
          key?: string
          kind?: string
          label?: string
          last_attempt_at?: string | null
          last_error?: string | null
          last_good_sync_at?: string | null
          reply_coverage?: string
          sync_cursor?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      work_stops: {
        Row: {
          contact_key: string
          source: string
          stopped_at: string
        }
        ComputedFields: never
        Insert: {
          contact_key: string
          source: string
          stopped_at?: string
        }
        Update: {
          contact_key?: string
          source?: string
          stopped_at?: string
        }
        Relationships: []
      }
      work_sync_runs: {
        Row: {
          duplicates: number | null
          excluded: number | null
          finished_at: string | null
          id: string
          max_delay_seconds: number | null
          new_events: number | null
          note: string | null
          ok: boolean
          recovered: number | null
          seen: number | null
          source: string
          started_at: string
          unexplained_missing: number | null
        }
        ComputedFields: never
        Insert: {
          duplicates?: number | null
          excluded?: number | null
          finished_at?: string | null
          id?: string
          max_delay_seconds?: number | null
          new_events?: number | null
          note?: string | null
          ok?: boolean
          recovered?: number | null
          seen?: number | null
          source: string
          started_at?: string
          unexplained_missing?: number | null
        }
        Update: {
          duplicates?: number | null
          excluded?: number | null
          finished_at?: string | null
          id?: string
          max_delay_seconds?: number | null
          new_events?: number | null
          note?: string | null
          ok?: boolean
          recovered?: number | null
          seen?: number | null
          source?: string
          started_at?: string
          unexplained_missing?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "work_sync_runs_source_fkey"
            columns: ["source"]
            isOneToOne: false
            referencedRelation: "work_sources"
            referencedColumns: ["key"]
          },
        ]
      }
      work_website_receipts: {
        Row: {
          contact_at: string
          lead_id: string
        }
        ComputedFields: never
        Insert: {
          contact_at?: string
          lead_id: string
        }
        Update: {
          contact_at?: string
          lead_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "work_website_receipts_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: true
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      work_queue: {
        Row: {
          ambiguity_note: string | null
          ambiguous: boolean | null
          attempts: number | null
          bucket: string | null
          channels: string[] | null
          classification: string | null
          coverage_gap: boolean | null
          created_at: string | null
          departure_at: string | null
          display_name: string | null
          due_at: string | null
          escalation_level: number | null
          escalation_reason: string | null
          evidence_refs: string[] | null
          first_human_response_at: string | null
          first_response_due_at: string | null
          has_email: boolean | null
          has_phone: boolean | null
          hello_channel_id: number | null
          historic: boolean | null
          id: string | null
          intent: string | null
          is_escalated: boolean | null
          last_human_response_at: string | null
          last_inbound_at: string | null
          lead_id: string | null
          management_due_at: string | null
          merged_into: string | null
          milestones: string[] | null
          next_action: string | null
          next_action_due_at: string | null
          origin: string | null
          origin_hint: string | null
          out_of_hours: boolean | null
          overdue: boolean | null
          owner_id: string | null
          phone_tail: string | null
          promised_at: string | null
          queue: string | null
          reason: string | null
          received_at: string | null
          reference: string | null
          resolution_kind: string | null
          resolution_ref: string | null
          resolved_at: string | null
          sales_suppressed: boolean | null
          sort_rank: number | null
          source_key: string | null
          state: string | null
          summary: string | null
          summary_event_count: number | null
          summary_source: string | null
          supervisor_due_at: string | null
          thread_keys: string[] | null
          tier: string | null
          updated_at: string | null
          website_handoff: boolean | null
        }
        ComputedFields: never
        Relationships: []
      }
      work_scoped_cases: {
        Row: {
          ambiguity_note: string | null
          ambiguous: boolean | null
          attempts: number | null
          channels: string[] | null
          classification: string | null
          coverage_gap: boolean | null
          created_at: string | null
          departure_at: string | null
          display_name: string | null
          escalation_level: number | null
          escalation_reason: string | null
          evidence_refs: string[] | null
          first_human_response_at: string | null
          first_response_due_at: string | null
          has_email: boolean | null
          has_phone: boolean | null
          hello_channel_id: number | null
          historic: boolean | null
          id: string | null
          in_scope: boolean | null
          intent: string | null
          last_inbound_at: string | null
          lead_id: string | null
          management_due_at: string | null
          merged_into: string | null
          milestones: string[] | null
          next_action: string | null
          next_action_due_at: string | null
          origin: string | null
          origin_hint: string | null
          out_of_hours: boolean | null
          owner_id: string | null
          phone_tail: string | null
          promised_at: string | null
          queue: string | null
          reason: string | null
          received_at: string | null
          reference: string | null
          resolution_kind: string | null
          resolution_ref: string | null
          resolved_at: string | null
          sales_suppressed: boolean | null
          source_key: string | null
          state: string | null
          summary: string | null
          summary_event_count: number | null
          summary_source: string | null
          supervisor_due_at: string | null
          thread_keys: string[] | null
          tier: string | null
          updated_at: string | null
          website_handoff: boolean | null
        }
        ComputedFields: never
        Insert: {
          ambiguity_note?: string | null
          ambiguous?: boolean | null
          attempts?: number | null
          channels?: string[] | null
          classification?: string | null
          coverage_gap?: boolean | null
          created_at?: string | null
          departure_at?: string | null
          display_name?: string | null
          escalation_level?: number | null
          escalation_reason?: string | null
          evidence_refs?: string[] | null
          first_human_response_at?: string | null
          first_response_due_at?: string | null
          has_email?: boolean | null
          has_phone?: boolean | null
          hello_channel_id?: number | null
          historic?: boolean | null
          id?: string | null
          in_scope?: boolean | null
          intent?: string | null
          last_inbound_at?: string | null
          lead_id?: string | null
          management_due_at?: string | null
          merged_into?: string | null
          milestones?: string[] | null
          next_action?: string | null
          next_action_due_at?: string | null
          origin?: string | null
          origin_hint?: string | null
          out_of_hours?: boolean | null
          owner_id?: string | null
          phone_tail?: string | null
          promised_at?: string | null
          queue?: string | null
          reason?: string | null
          received_at?: string | null
          reference?: string | null
          resolution_kind?: string | null
          resolution_ref?: string | null
          resolved_at?: string | null
          sales_suppressed?: boolean | null
          source_key?: string | null
          state?: string | null
          summary?: string | null
          summary_event_count?: number | null
          summary_source?: string | null
          supervisor_due_at?: string | null
          thread_keys?: string[] | null
          tier?: string | null
          updated_at?: string | null
          website_handoff?: boolean | null
        }
        Update: {
          ambiguity_note?: string | null
          ambiguous?: boolean | null
          attempts?: number | null
          channels?: string[] | null
          classification?: string | null
          coverage_gap?: boolean | null
          created_at?: string | null
          departure_at?: string | null
          display_name?: string | null
          escalation_level?: number | null
          escalation_reason?: string | null
          evidence_refs?: string[] | null
          first_human_response_at?: string | null
          first_response_due_at?: string | null
          has_email?: boolean | null
          has_phone?: boolean | null
          hello_channel_id?: number | null
          historic?: boolean | null
          id?: string | null
          in_scope?: boolean | null
          intent?: string | null
          last_inbound_at?: string | null
          lead_id?: string | null
          management_due_at?: string | null
          merged_into?: string | null
          milestones?: string[] | null
          next_action?: string | null
          next_action_due_at?: string | null
          origin?: string | null
          origin_hint?: string | null
          out_of_hours?: boolean | null
          owner_id?: string | null
          phone_tail?: string | null
          promised_at?: string | null
          queue?: string | null
          reason?: string | null
          received_at?: string | null
          reference?: string | null
          resolution_kind?: string | null
          resolution_ref?: string | null
          resolved_at?: string | null
          sales_suppressed?: boolean | null
          source_key?: string | null
          state?: string | null
          summary?: string | null
          summary_event_count?: number | null
          summary_source?: string | null
          supervisor_due_at?: string | null
          thread_keys?: string[] | null
          tier?: string | null
          updated_at?: string | null
          website_handoff?: boolean | null
        }
        Relationships: [
          {
            foreignKeyName: "work_cases_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_cases_merged_into_fkey"
            columns: ["merged_into"]
            isOneToOne: false
            referencedRelation: "work_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_cases_merged_into_fkey"
            columns: ["merged_into"]
            isOneToOne: false
            referencedRelation: "work_scoped_cases"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      admin_exists: { Args: Record<PropertyKey, never>; Returns: boolean }
      can_view_lead: {
        Args: { _lead_assigned_to: string; _user_id: string }
        Returns: boolean
      }
      can_view_work_case: {
        Args: { _classification: string; _owner: string; _uid: string }
        Returns: boolean
      }
      claim_website_hello: { Args: Record<PropertyKey, never>; Returns: Json }
      claim_website_hello_pilot: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      claim_website_inbox: { Args: Record<PropertyKey, never>; Returns: Json }
      finish_website_hello: {
        Args: {
          _agent_id: number
          _channel_id: number
          _lead_id: string
          _lease: string
          _provider_id: string
          _reason: string
          _result: string
        }
        Returns: boolean
      }
      finish_website_inbox: {
        Args: {
          _agent_id: number
          _channel_id: number
          _lead_id: string
          _lease: string
          _reason: string
          _result: string
        }
        Returns: boolean
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_ops_member: { Args: { _user_id: string }; Returns: boolean }
      is_supervisor_of: {
        Args: { _member_id: string; _supervisor_id: string }
        Returns: boolean
      }
      rebuild_trip_destination_benchmarks: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      rebuild_trip_destination_outcome_benchmarks: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      rebuild_trip_hotel_frequency: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      rebuild_trip_pitch_outcome_memory: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      rebuild_trip_product_outcome_memory: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      rebuild_trip_similar_cases: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      register_trip_attachment: {
        Args: {
          _category: string
          _file_name: string
          _file_size: number
          _id: string
          _lead_id: string
          _mime_type: string
          _storage_path: string
          _token: string
        }
        Returns: string
      }
      resolve_trip_access: {
        Args: { _action: string; _lead_id: string; _token: string }
        Returns: string
      }
      stop_website_hello: { Args: { _lead_id: string }; Returns: boolean }
      suppress_website_hello: { Args: { _phone: string }; Returns: boolean }
      take_website_desk: {
        Args: { _kind: string; _nonce: string; _pin: string; _scope: string }
        Returns: Json
      }
      take_website_hello_access_check: {
        Args: { _nonce: string }
        Returns: boolean
      }
      take_website_hello_wake: { Args: { _token: string }; Returns: boolean }
      upsert_lead_with_dedup: {
        Args: {
          _audience_type?: Database["public"]["Enums"]["audience_type"]
          _city?: string
          _company_name?: string
          _destination_type?: string
          _detected_trip_type?: string
          _email?: string
          _emi_flag?: boolean
          _full_name: string
          _insurance_flag?: boolean
          _lead_source_page?: string
          _lead_source_type?: Database["public"]["Enums"]["lead_source_type"]
          _message?: string
          _metadata_json?: Json
          _mobile_number?: string
          _pg_flag?: boolean
          _quote_amount?: number
          _quote_file_name?: string
          _quote_file_url?: string
          _website_url?: string
        }
        Returns: Json
      }
      website_desk_step: {
        Args: { _id: string; _info?: Json; _lease: string; _step: string }
        Returns: boolean
      }
      website_hello_callback: {
        Args: { _ref: string; _staff: string }
        Returns: Json
      }
      website_hello_claim_once: { Args: { _nonce: string }; Returns: Json }
      website_hello_event: {
        Args: {
          _kind: string
          _phone: string
          _provider_id: string
          _reference: string
        }
        Returns: boolean
      }
      website_hello_find: { Args: { _reference: string }; Returns: string }
      website_hello_handoff_arm: {
        Args: { _lead_id: string; _lease: string }
        Returns: string
      }
      website_hello_handoff_begin: {
        Args: { _lead_id: string; _provider_id: string }
        Returns: string
      }
      website_hello_handoff_finish: {
        Args: {
          _channel_id: number
          _lead_id: string
          _lease: string
          _reason: string
          _result: string
        }
        Returns: boolean
      }
      website_hello_handoff_mark_put: {
        Args: { _channel_id: number; _lead_id: string; _lease: string }
        Returns: boolean
      }
      website_hello_handoff_permitted: {
        Args: { _lead_id: string; _lease: string }
        Returns: boolean
      }
      website_hello_handoff_receipt: {
        Args: {
          _kind: string
          _lead_id: string
          _lease: string
          _meta: string
          _sent_at: string
        }
        Returns: boolean
      }
      website_hello_handoff_reply: {
        Args: {
          _lead_id: string
          _lease: string
          _meta: string
          _proof: string
          _reply_at: string
        }
        Returns: boolean
      }
      website_hello_list: {
        Args: { _limit: number; _offset: number }
        Returns: Json
      }
      website_hello_matched: {
        Args: { _lead_id: string; _lease: string }
        Returns: boolean
      }
      website_hello_permitted: {
        Args: { _lead_id: string; _lease: string }
        Returns: boolean
      }
      website_hello_status: { Args: { _lead_id: string }; Returns: Json }
      website_hello_v5_event: {
        Args: {
          _kind: string
          _meta: string
          _phone: string
          _provider: string
          _template: string
          _ts: string
        }
        Returns: string
      }
      website_hello_v5_proof: {
        Args: { _lead_id: string; _lease: string; _mode: string }
        Returns: Json
      }
      website_hello_wake_due: {
        Args: { _new_lead_id: string }
        Returns: string
      }
      website_inbox_permitted: {
        Args: { _lead_id: string; _lease: string }
        Returns: boolean
      }
      website_thread_context: {
        Args: { _lead_id: string; _lease: string; _mode: string }
        Returns: Json
      }
      website_thread_permitted: {
        Args: { _lead_id: string; _lease: string; _mode: string }
        Returns: boolean
      }
      work_activate_claims: { Args: { _users: string[] }; Returns: number }
      work_alert_read: { Args: { _id: string }; Returns: boolean }
      work_can_act: {
        Args: { _classification: string; _owner: string; _uid: string }
        Returns: boolean
      }
      work_case_in_scope: { Args: { _case: string }; Returns: boolean }
      work_claim_detail: { Args: { _case: string }; Returns: Json }
      work_claim_last_reply: { Args: { _case: string }; Returns: string }
      work_claim_worker: { Args: Record<PropertyKey, never>; Returns: string }
      work_claims_member: { Args: { _uid: string }; Returns: boolean }
      work_claims_members: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      work_claims_safe: {
        Args: Record<PropertyKey, never>
        Returns: {
          ambiguity_note: string | null
          ambiguous: boolean
          attempts: number
          channels: string[]
          classification: string
          coverage_gap: boolean
          created_at: string
          departure_at: string | null
          display_name: string
          escalation_level: number
          escalation_reason: string | null
          evidence_refs: string[]
          first_human_response_at: string | null
          first_response_due_at: string | null
          has_email: boolean
          has_phone: boolean
          hello_channel_id: number | null
          historic: boolean
          id: string
          in_scope: boolean | null
          intent: string
          last_inbound_at: string | null
          lead_id: string | null
          management_due_at: string | null
          merged_into: string | null
          milestones: string[]
          next_action: string
          next_action_due_at: string | null
          origin: string
          origin_hint: string | null
          out_of_hours: boolean
          owner_id: string | null
          phone_tail: string | null
          promised_at: string | null
          queue: string
          reason: string
          received_at: string
          reference: string
          resolution_kind: string | null
          resolution_ref: string | null
          resolved_at: string | null
          sales_suppressed: boolean
          source_key: string | null
          state: string
          summary: string | null
          summary_event_count: number
          summary_source: string | null
          supervisor_due_at: string | null
          thread_keys: string[]
          tier: string
          updated_at: string
          website_handoff: boolean
        }[]
        SetofOptions: {
          from: "*"
          to: "work_cases"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      work_commitment_update: {
        Args: { _due?: string; _id: string; _state?: string }
        Returns: boolean
      }
      work_configure_hours: {
        Args: { _days: number[]; _end: string; _sla: Json; _start: string }
        Returns: boolean
      }
      work_contact: { Args: { _case: string }; Returns: Json }
      work_correct: {
        Args: {
          _case: string
          _reason?: string
          _summary?: string
          _tier?: string
        }
        Returns: boolean
      }
      work_coverage: { Args: Record<PropertyKey, never>; Returns: Json }
      work_hello_owner: { Args: { _agent: number }; Returns: string }
      work_is_private_owner: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      work_merge_by_reference: {
        Args: { _keep: string; _reference: string }
        Returns: boolean
      }
      work_merge_cases: {
        Args: { _keep: string; _other: string }
        Returns: boolean
      }
      work_move: { Args: { _case: string; _queue: string }; Returns: boolean }
      work_operations_overview: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      work_overview: { Args: Record<PropertyKey, never>; Returns: Json }
      work_private_owner: { Args: Record<PropertyKey, never>; Returns: string }
      work_privatise_linked: { Args: { _case: string }; Returns: boolean }
      work_public_source: {
        Args: { _page: string; _type: string }
        Returns: boolean
      }
      work_reassign: {
        Args: { _case: string; _owner: string }
        Returns: boolean
      }
      work_record_outcome: {
        Args: {
          _case: string
          _due?: string
          _evidence_kind?: string
          _evidence_ref?: string
          _note?: string
          _outcome: string
        }
        Returns: Json
      }
      work_recovery: { Args: Record<PropertyKey, never>; Returns: Json }
      work_redact_text: { Args: { _text: string }; Returns: string }
      work_release_worker: { Args: { _token: string }; Returns: boolean }
      work_restrict_linked: {
        Args: { _case: string; _level: string }
        Returns: boolean
      }
      work_restricted_summary: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      work_safety_status: { Args: Record<PropertyKey, never>; Returns: Json }
      work_scrub_case: { Args: { _case: string }; Returns: boolean }
      work_sensitive_text: { Args: { _text: string }; Returns: boolean }
      work_take_claim: { Args: { _case: string }; Returns: boolean }
      work_team_summary: { Args: Record<PropertyKey, never>; Returns: Json }
      work_verify_evidence: {
        Args: {
          _case: string
          _kind: string
          _proof: string
          _reference: string
        }
        Returns: boolean
      }
      work_website_feed: {
        Args: { _limit?: number; _since: string }
        Returns: Json
      }
    }
    Enums: {
      app_role: "admin" | "team_member" | "super_admin" | "team_supervisor"
      audience_type: "traveler" | "agent" | "developer" | "partner" | "other"
      lead_outcome: "open" | "won" | "lost"
      lead_priority: "low" | "medium" | "high" | "urgent"
      lead_source_type:
        | "contact_form"
        | "traveler_quote_unlock"
        | "agent_quote_review"
        | "sandbox_access_request"
        | "production_access_request"
        | "demo_request"
        | "support_request"
        | "integration_query"
        | "excel_import"
        | "manual_entry"
        | "offline_calling"
        | "whatsapp_inbound"
        | "referral"
        | "existing_partner"
        | "event_lead"
        | "itinerary_upload"
        | "insurance_query"
        | "traveler_emi_enquiry"
      lead_stage:
        | "new"
        | "reviewed"
        | "contacted"
        | "qualified"
        | "follow_up_scheduled"
        | "in_progress"
        | "won"
        | "lost"
        | "archived"
      lead_status:
        | "new"
        | "contacted"
        | "qualified"
        | "waiting_for_customer"
        | "demo_scheduled"
        | "sandbox_issued"
        | "production_review"
        | "converted"
        | "closed_lost"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "team_member", "super_admin", "team_supervisor"],
      audience_type: ["traveler", "agent", "developer", "partner", "other"],
      lead_outcome: ["open", "won", "lost"],
      lead_priority: ["low", "medium", "high", "urgent"],
      lead_source_type: [
        "contact_form",
        "traveler_quote_unlock",
        "agent_quote_review",
        "sandbox_access_request",
        "production_access_request",
        "demo_request",
        "support_request",
        "integration_query",
        "excel_import",
        "manual_entry",
        "offline_calling",
        "whatsapp_inbound",
        "referral",
        "existing_partner",
        "event_lead",
        "itinerary_upload",
        "insurance_query",
        "traveler_emi_enquiry",
      ],
      lead_stage: [
        "new",
        "reviewed",
        "contacted",
        "qualified",
        "follow_up_scheduled",
        "in_progress",
        "won",
        "lost",
        "archived",
      ],
      lead_status: [
        "new",
        "contacted",
        "qualified",
        "waiting_for_customer",
        "demo_scheduled",
        "sandbox_issued",
        "production_review",
        "converted",
        "closed_lost",
      ],
    },
  },
} as const
