--
-- Room booking database structure. No rows. ./dev.sh loads this on a new database.
--

-- Dumped from database version 14.19 (Homebrew)
-- Dumped by pg_dump version 16.15 (Homebrew)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: booking_approval_types; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.booking_approval_types AS ENUM (
    'REQUIRED',
    'NOT_REQUIRED'
);


--
-- Name: booking_statuses; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.booking_statuses AS ENUM (
    'UNDER_REVIEW',
    'APPROVED',
    'REJECTED',
    'CANCELED'
);


--
-- Name: booking_types; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.booking_types AS ENUM (
    'FULLY',
    'PARTIAL'
);


--
-- Name: gender_types; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.gender_types AS ENUM (
    'M',
    'F',
    'OTHER'
);


--
-- Name: room_types; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.room_types AS ENUM (
    'SEMINAR',
    'LECTURE_HALL',
    'COMPUTER_LAB',
    'CONFERENCE_ROOM',
    'AUDITORIUM',
    'EXAMINATION_ROOM',
    'MEETING_ROOM',
    'OTHER'
);


--
-- Name: user_types; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.user_types AS ENUM (
    'STUDENT',
    'STAFF',
    'ADMIN',
    'GUEST'
);


SET default_table_access_method = heap;

--
-- Name: attachments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attachments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    created_by bigint,
    updated_at timestamp without time zone,
    updated_by bigint,
    state integer DEFAULT 1,
    name character varying(255),
    original_name character varying(255),
    path_file character varying(255),
    content_type character varying(255),
    size double precision,
    extra_data jsonb
);


--
-- Name: auth_user_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_user_permissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone,
    created_by bigint,
    updated_by bigint,
    state integer DEFAULT 1 NOT NULL,
    org_id bigint NOT NULL,
    user_id bigint NOT NULL,
    permission_id uuid NOT NULL
);


--
-- Name: seq_auth_users; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.seq_auth_users
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: auth_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_users (
    id bigint DEFAULT nextval('public.seq_auth_users'::regclass) NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    created_by bigint,
    updated_at timestamp without time zone,
    updated_by bigint,
    state integer DEFAULT 1,
    first_name character varying,
    last_name character varying,
    gender public.gender_types DEFAULT 'M'::public.gender_types,
    birth_date date,
    username character varying,
    password character varying,
    user_type public.user_types DEFAULT 'STAFF'::public.user_types
);


--
-- Name: occupancy_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.occupancy_settings (
    id integer DEFAULT 1 NOT NULL,
    periodic_interval_seconds integer DEFAULT 300 NOT NULL,
    heartbeat_timeout_seconds integer DEFAULT 90 NOT NULL,
    no_show_grace_minutes integer DEFAULT 15 NOT NULL,
    overstay_grace_minutes integer DEFAULT 10 NOT NULL,
    early_arrival_minutes integer DEFAULT 30 NOT NULL,
    retention_days integer DEFAULT 365 NOT NULL,
    early_finish_vacancy_minutes integer DEFAULT 30 NOT NULL,
    early_finish_alerts_enabled boolean DEFAULT true NOT NULL,
    auto_no_show_release_enabled boolean DEFAULT false NOT NULL,
    CONSTRAINT occupancy_settings_id_check CHECK ((id = 1))
);


--
-- Name: room_bookings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.room_bookings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    created_by bigint,
    updated_at timestamp without time zone,
    updated_by bigint,
    state integer DEFAULT 1,
    room_id uuid,
    user_id bigint,
    date date,
    start_hour time without time zone,
    end_hour time without time zone,
    status public.booking_statuses DEFAULT 'UNDER_REVIEW'::public.booking_statuses,
    description character varying,
    participants_count integer,
    attachments_file_id uuid,
    cancellation_note character varying,
    rejected_note character varying,
    actual_started_at timestamp with time zone,
    actual_finished_at timestamp with time zone,
    finish_reason character varying(40),
    finish_note text,
    finish_difference_minutes integer,
    actual_duration_minutes integer,
    occupancy_lifecycle character varying(40) DEFAULT 'SCHEDULED'::character varying NOT NULL,
    vacant_since timestamp with time zone,
    confirmed_vacant_minutes integer,
    CONSTRAINT room_bookings_finish_reason_chk CHECK (((finish_reason IS NULL) OR ((finish_reason)::text = ANY ((ARRAY['ADMIN_MANUAL_FINISH'::character varying, 'AUTO_RELEASE_NO_SHOW'::character varying, 'ADMIN_CONFIRMED_EARLY_FINISH'::character varying, 'NORMAL_COMPLETION'::character varying, 'ADMIN_MANUAL_CANCELLATION'::character varying])::text[])))),
    CONSTRAINT room_bookings_lifecycle_chk CHECK (((occupancy_lifecycle)::text = ANY ((ARRAY['SCHEDULED'::character varying, 'ACTIVE'::character varying, 'POSSIBLY_FINISHED_EARLY'::character varying, 'POSSIBLE_NO_SHOW'::character varying, 'FINISHED_EARLY'::character varying, 'COMPLETED'::character varying, 'AUTO_RELEASED'::character varying, 'CANCELED'::character varying])::text[])))
);


--
-- Name: room_devices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.room_devices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    room_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    device_type character varying(40) DEFAULT 'XIAO_ESP32S3_SENSE'::character varying NOT NULL,
    token_hash character varying(64) NOT NULL,
    token_prefix character varying(12) NOT NULL,
    connection_status character varying(20) DEFAULT 'OFFLINE'::character varying NOT NULL,
    last_heartbeat timestamp with time zone,
    simulator_enabled boolean DEFAULT false NOT NULL,
    state integer DEFAULT 1 NOT NULL,
    monitoring_enabled boolean DEFAULT false NOT NULL,
    camera_index integer DEFAULT 0 NOT NULL,
    confidence_threshold numeric(4,3) DEFAULT 0.500 NOT NULL,
    detection_interval_seconds integer DEFAULT 2 NOT NULL,
    absence_grace_seconds integer DEFAULT 10 NOT NULL,
    observation_interval_seconds integer,
    model_name character varying(40),
    last_fps numeric(6,1)
);


--
-- Name: room_object_sightings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.room_object_sightings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    room_id uuid NOT NULL,
    device_id uuid NOT NULL,
    label character varying(40) NOT NULL,
    category character varying(20) NOT NULL,
    confidence numeric(5,4) NOT NULL,
    sighting_type character varying(20) NOT NULL,
    person_present boolean NOT NULL,
    detected_at timestamp with time zone NOT NULL,
    model_name character varying(40),
    CONSTRAINT room_object_sightings_category_chk CHECK (((category)::text = ANY ((ARRAY['ITEM'::character varying, 'FIXTURE'::character varying])::text[]))),
    CONSTRAINT room_object_sightings_confidence_chk CHECK (((confidence >= (0)::numeric) AND (confidence <= (1)::numeric))),
    CONSTRAINT room_object_sightings_type_chk CHECK (((sighting_type)::text = ANY ((ARRAY['SEEN'::character varying, 'STILL_PRESENT'::character varying, 'GONE'::character varying])::text[])))
);


--
-- Name: room_occupancy_alerts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.room_occupancy_alerts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    room_id uuid NOT NULL,
    device_id uuid,
    booking_id uuid,
    alert_type character varying(40) NOT NULL,
    description text NOT NULL,
    alert_at timestamp with time zone NOT NULL,
    resolution_status character varying(20) DEFAULT 'OPEN'::character varying NOT NULL,
    resolved_at timestamp with time zone,
    CONSTRAINT room_occupancy_alerts_resolution_chk CHECK (((resolution_status)::text = ANY ((ARRAY['OPEN'::character varying, 'RESOLVED'::character varying])::text[]))),
    CONSTRAINT room_occupancy_alerts_type_chk CHECK (((alert_type)::text = ANY ((ARRAY['POSSIBLE_NO_SHOW'::character varying, 'OCCUPIED_WITHOUT_BOOKING'::character varying, 'POSSIBLE_OVERSTAY'::character varying, 'DEVICE_OFFLINE'::character varying])::text[])))
);


--
-- Name: room_occupancy_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.room_occupancy_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    room_id uuid NOT NULL,
    device_id uuid NOT NULL,
    occupancy_status character varying(20) NOT NULL,
    event_type character varying(40) NOT NULL,
    observation_kind character varying(20) NOT NULL,
    confidence numeric(5,4),
    detected_at timestamp with time zone NOT NULL,
    booking_id uuid,
    booking_context character varying(40) NOT NULL,
    classification character varying(40) NOT NULL,
    source character varying(20) NOT NULL,
    inference_mode character varying(40) NOT NULL,
    model_name character varying(40),
    CONSTRAINT room_occupancy_events_inference_chk CHECK (((inference_mode)::text = ANY ((ARRAY['REAL_INFERENCE'::character varying, 'SYNTHETIC_SIGNAL'::character varying, 'REAL_AI'::character varying])::text[]))),
    CONSTRAINT room_occupancy_events_simulator_claim_chk CHECK (((((source)::text <> 'SIMULATOR'::text) OR ((inference_mode)::text = 'SYNTHETIC_SIGNAL'::text)) AND (((source)::text <> 'MACBOOK_CAMERA'::text) OR ((inference_mode)::text = 'REAL_AI'::text)))),
    CONSTRAINT room_occupancy_events_source_chk CHECK (((source)::text = ANY ((ARRAY['REAL_DEVICE'::character varying, 'SIMULATOR'::character varying, 'MACBOOK_CAMERA'::character varying])::text[]))),
    CONSTRAINT room_occupancy_events_status_chk CHECK (((occupancy_status)::text = ANY ((ARRAY['OCCUPIED'::character varying, 'VACANT'::character varying])::text[]))),
    CONSTRAINT room_occupancy_events_type_chk CHECK (((event_type)::text = ANY ((ARRAY['PERSON_DETECTED'::character varying, 'NO_PERSON_DETECTED'::character varying, 'PERSON_LEFT'::character varying])::text[])))
);


--
-- Name: room_presence_current; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.room_presence_current (
    room_id uuid NOT NULL,
    person_detected boolean DEFAULT false NOT NULL,
    presence_status character varying(20) DEFAULT 'UNKNOWN'::character varying NOT NULL,
    source character varying(30) DEFAULT 'PSOC_E84'::character varying,
    last_seen_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    device_id uuid,
    last_person_at timestamp with time zone,
    last_vacant_at timestamp with time zone,
    last_observed_at timestamp with time zone,
    device_status character varying(20) DEFAULT 'OFFLINE'::character varying NOT NULL,
    booking_context character varying(40),
    booking_id uuid,
    classification character varying(40),
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    last_confidence numeric(5,4)
);


--
-- Name: rooms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rooms (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    created_by bigint,
    updated_at timestamp without time zone,
    updated_by bigint,
    state integer DEFAULT 1,
    building character varying,
    room_number character varying,
    room_type public.room_types DEFAULT 'SEMINAR'::public.room_types,
    booking_type public.booking_types DEFAULT 'FULLY'::public.booking_types,
    description character varying,
    booking_approval public.booking_approval_types,
    capacity integer NOT NULL,
    CONSTRAINT rooms_capacity_positive CHECK ((capacity >= 1))
);


--
-- Name: system_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.system_permissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    attributes json,
    created_at timestamp without time zone,
    created_by bigint,
    state integer DEFAULT 1,
    update_id bigint,
    updated_at timestamp without time zone,
    updated_by bigint,
    version integer,
    code character varying(255),
    name1 character varying,
    name2 character varying,
    name3 character varying
);


--
-- Name: attachments attachments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attachments
    ADD CONSTRAINT attachments_pkey PRIMARY KEY (id);


--
-- Name: auth_user_permissions auth_user_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_user_permissions
    ADD CONSTRAINT auth_user_permissions_pkey PRIMARY KEY (id);


--
-- Name: auth_users auth_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_users
    ADD CONSTRAINT auth_users_pkey PRIMARY KEY (id);


--
-- Name: occupancy_settings occupancy_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.occupancy_settings
    ADD CONSTRAINT occupancy_settings_pkey PRIMARY KEY (id);


--
-- Name: room_bookings room_bookings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_bookings
    ADD CONSTRAINT room_bookings_pkey PRIMARY KEY (id);


--
-- Name: room_devices room_devices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_devices
    ADD CONSTRAINT room_devices_pkey PRIMARY KEY (id);


--
-- Name: room_devices room_devices_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_devices
    ADD CONSTRAINT room_devices_token_hash_key UNIQUE (token_hash);


--
-- Name: room_object_sightings room_object_sightings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_object_sightings
    ADD CONSTRAINT room_object_sightings_pkey PRIMARY KEY (id);


--
-- Name: room_occupancy_alerts room_occupancy_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_occupancy_alerts
    ADD CONSTRAINT room_occupancy_alerts_pkey PRIMARY KEY (id);


--
-- Name: room_occupancy_events room_occupancy_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_occupancy_events
    ADD CONSTRAINT room_occupancy_events_pkey PRIMARY KEY (id);


--
-- Name: room_presence_current room_presence_current_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_presence_current
    ADD CONSTRAINT room_presence_current_pkey PRIMARY KEY (room_id);


--
-- Name: rooms rooms_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rooms
    ADD CONSTRAINT rooms_pkey PRIMARY KEY (id);


--
-- Name: system_permissions system_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_permissions
    ADD CONSTRAINT system_permissions_pkey PRIMARY KEY (id);


--
-- Name: auth_user_permissions_user_id_permission_id_uindex; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX auth_user_permissions_user_id_permission_id_uindex ON public.auth_user_permissions USING btree (user_id, permission_id) WHERE (state = 1);


--
-- Name: room_devices_one_active_room; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX room_devices_one_active_room ON public.room_devices USING btree (room_id) WHERE (state = 1);


--
-- Name: room_object_sightings_dedupe; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX room_object_sightings_dedupe ON public.room_object_sightings USING btree (device_id, label, detected_at, sighting_type);


--
-- Name: room_object_sightings_room_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX room_object_sightings_room_time ON public.room_object_sightings USING btree (room_id, detected_at DESC);


--
-- Name: room_occupancy_alerts_open_booking; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX room_occupancy_alerts_open_booking ON public.room_occupancy_alerts USING btree (room_id, alert_type, booking_id) WHERE (((resolution_status)::text = 'OPEN'::text) AND (booking_id IS NOT NULL));


--
-- Name: room_occupancy_alerts_open_room; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX room_occupancy_alerts_open_room ON public.room_occupancy_alerts USING btree (room_id, alert_type) WHERE (((resolution_status)::text = 'OPEN'::text) AND (booking_id IS NULL));


--
-- Name: room_occupancy_alerts_open_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX room_occupancy_alerts_open_time ON public.room_occupancy_alerts USING btree (resolution_status, alert_at DESC);


--
-- Name: room_occupancy_events_dedupe; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX room_occupancy_events_dedupe ON public.room_occupancy_events USING btree (device_id, detected_at, event_type);


--
-- Name: room_occupancy_events_room_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX room_occupancy_events_room_time ON public.room_occupancy_events USING btree (room_id, detected_at DESC);


--
-- Name: system_permissions_code_uindex; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX system_permissions_code_uindex ON public.system_permissions USING btree (code) WHERE (state = 1);


--
-- Name: auth_user_permissions fk4epu0iux3nt1533prd7silkfb; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_user_permissions
    ADD CONSTRAINT fk4epu0iux3nt1533prd7silkfb FOREIGN KEY (user_id) REFERENCES public.auth_users(id);


--
-- Name: auth_user_permissions fkroq0vb7xke333m4dnm3dyto3x; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_user_permissions
    ADD CONSTRAINT fkroq0vb7xke333m4dnm3dyto3x FOREIGN KEY (permission_id) REFERENCES public.system_permissions(id);


--
-- Name: room_bookings room_bookings_attachments_file_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_bookings
    ADD CONSTRAINT room_bookings_attachments_file_id_fkey FOREIGN KEY (attachments_file_id) REFERENCES public.attachments(id);


--
-- Name: room_bookings room_bookings_room_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_bookings
    ADD CONSTRAINT room_bookings_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.rooms(id);


--
-- Name: room_bookings room_bookings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_bookings
    ADD CONSTRAINT room_bookings_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.auth_users(id);


--
-- Name: room_devices room_devices_room_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_devices
    ADD CONSTRAINT room_devices_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.rooms(id);


--
-- Name: room_object_sightings room_object_sightings_room_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_object_sightings
    ADD CONSTRAINT room_object_sightings_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.rooms(id);


--
-- Name: room_occupancy_alerts room_occupancy_alerts_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_occupancy_alerts
    ADD CONSTRAINT room_occupancy_alerts_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.room_bookings(id) ON DELETE SET NULL;


--
-- Name: room_occupancy_alerts room_occupancy_alerts_room_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_occupancy_alerts
    ADD CONSTRAINT room_occupancy_alerts_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.rooms(id);


--
-- Name: room_occupancy_events room_occupancy_events_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_occupancy_events
    ADD CONSTRAINT room_occupancy_events_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.room_bookings(id) ON DELETE SET NULL;


--
-- Name: room_occupancy_events room_occupancy_events_room_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_occupancy_events
    ADD CONSTRAINT room_occupancy_events_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.rooms(id);


--
-- Name: room_presence_current room_presence_current_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_presence_current
    ADD CONSTRAINT room_presence_current_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.room_bookings(id) ON DELETE SET NULL;


--
-- Name: room_presence_current room_presence_current_room_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_presence_current
    ADD CONSTRAINT room_presence_current_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.rooms(id);


--
-- PostgreSQL database dump complete
--

