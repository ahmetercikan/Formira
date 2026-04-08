-- ============================================
-- DGPays Integration Platform - PostgreSQL Schema
-- ============================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================
-- 1. TENANTS (Multi-tenant isolation)
-- ============================================
CREATE TABLE IF NOT EXISTS tenants (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    slug VARCHAR(100) NOT NULL UNIQUE,
    status VARCHAR(50) DEFAULT 'active', -- active, inactive, suspended
    
    -- Jira Configuration
    jira_host VARCHAR(255),
    jira_email VARCHAR(255),
    jira_api_token_encrypted VARCHAR(1000),
    jira_project_key VARCHAR(50),
    jira_webhook_secret_encrypted VARCHAR(255),
    
    -- 4me Configuration
    xurrent_api_key_encrypted VARCHAR(1000),
    xurrent_account_id VARCHAR(100),
    xurrent_api_endpoint VARCHAR(255),
    xurrent_webhook_secret_encrypted VARCHAR(255),
    
    -- Settings
    sync_enabled BOOLEAN DEFAULT true,
    polling_enabled BOOLEAN DEFAULT true,
    polling_interval_minutes INT DEFAULT 15,
    
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW(),
    deleted_at TIMESTAMP NULL,
    
    CONSTRAINT unique_active_slug UNIQUE (slug, deleted_at)
);

CREATE INDEX idx_tenants_status ON tenants(status);
CREATE INDEX idx_tenants_deleted ON tenants(deleted_at);

-- ============================================
-- 2. INTEGRATION CONFIGS (Mapping rules per tenant/config)
-- ============================================
CREATE TABLE IF NOT EXISTS integration_configs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    
    -- Mapping identification
    jira_issue_type VARCHAR(100) NOT NULL, -- Bug, Task, Story, etc.
    xurrent_type VARCHAR(100) NOT NULL, -- incident, request, problem
    
    -- Field mappings (JSON)
    field_mappings JSONB DEFAULT '{}',
    priority_mapping JSONB DEFAULT '{}', -- Jira priority -> 4me impact
    status_mapping JSONB DEFAULT '{}',   -- Jira status -> 4me status
    
    -- Sync settings
    auto_sync_enabled BOOLEAN DEFAULT true,
    sync_direction VARCHAR(50) DEFAULT 'jira_to_xument', -- jira_to_xument, bidirectional
    
    -- Defaults
    default_impact VARCHAR(50) DEFAULT 'medium',
    default_urgency VARCHAR(50) DEFAULT 'medium',
    
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW(),
    deleted_at TIMESTAMP NULL,
    
    CONSTRAINT fk_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
    CONSTRAINT unique_config UNIQUE (tenant_id, jira_issue_type, xurrent_type, deleted_at)
);

CREATE INDEX idx_config_tenant ON integration_configs(tenant_id);
CREATE INDEX idx_config_active ON integration_configs(deleted_at);

-- ============================================
-- 3. SYNC LINKS (Jira ↔ 4me mapping)
-- ============================================
CREATE TABLE IF NOT EXISTS sync_links (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    
    -- Issue references
    jira_issue_key VARCHAR(50) NOT NULL, -- PROJ-123
    jira_issue_id VARCHAR(100) NOT NULL,
    xurrent_id VARCHAR(100),
    xurrent_type VARCHAR(50), -- incident, request, problem
    
    -- Sync state
    sync_status VARCHAR(50) DEFAULT 'pending', -- synced, pending, failed, conflict
    last_sync_direction VARCHAR(50), -- jira_to_xument, xurrent_to_jira
    
    -- Update tracking
    jira_updated_at TIMESTAMP,
    xurrent_updated_at TIMESTAMP,
    last_sync_at TIMESTAMP,
    
    -- Conflict handling
    has_conflict BOOLEAN DEFAULT false,
    conflict_resolution_strategy VARCHAR(50) DEFAULT 'jira_wins', -- jira_wins, xument_wins, manual
    last_error TEXT,
    
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW(),
    
    CONSTRAINT fk_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
    CONSTRAINT unique_issue UNIQUE (tenant_id, jira_issue_key)
);

CREATE INDEX idx_sync_tenant ON sync_links(tenant_id);
CREATE INDEX idx_sync_status ON sync_links(sync_status);
CREATE INDEX idx_sync_jira_key ON sync_links(jira_issue_key);
CREATE INDEX idx_sync_xument_id ON sync_links(xurrent_id);
CREATE INDEX idx_sync_updated ON sync_links(last_sync_at);

-- ============================================
-- 4. SYNC LOGS (Audit trail)
-- ============================================
CREATE TABLE IF NOT EXISTS sync_logs (
    id BIGSERIAL PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    
    -- Event info
    event_type VARCHAR(100), -- sync_created, sync_updated, sync_failed, conflict_detected
    direction VARCHAR(50),   -- jira_to_xument, xument_to_jira, webhook
    
    -- References
    jira_issue_key VARCHAR(50),
    xument_id VARCHAR(100),
    sync_link_id UUID REFERENCES sync_links(id) ON DELETE SET NULL,
    
    -- Result
    status VARCHAR(50), -- success, failed, partial
    error_message TEXT,
    error_code VARCHAR(50),
    
    -- Payloads
    request_payload JSONB,
    response_payload JSONB,
    
    -- Performance
    duration_ms INT,
    
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_log_tenant ON sync_logs(tenant_id);
CREATE INDEX idx_log_event_type ON sync_logs(event_type);
CREATE INDEX idx_log_created ON sync_logs(created_at DESC);
CREATE INDEX idx_log_jira_key ON sync_logs(jira_issue_key);
CREATE INDEX idx_log_xument_id ON sync_logs(xument_id);

-- ============================================
-- 5. RETRY QUEUE (Exponential backoff)
-- ============================================
CREATE TABLE IF NOT EXISTS retry_queue (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    
    -- Job info
    sync_link_id UUID NOT NULL REFERENCES sync_links(id) ON DELETE CASCADE,
    job_type VARCHAR(100), -- sync_to_xument, sync_to_jira, full_reconcile
    
    -- Retry logic
    attempt_count INT DEFAULT 0,
    max_attempts INT DEFAULT 6,
    next_retry_at TIMESTAMP NOT NULL,
    
    -- Error tracking
    last_error TEXT,
    last_error_code VARCHAR(50),
    
    -- Payload
    payload JSONB NOT NULL,
    
    status VARCHAR(50) DEFAULT 'pending', -- pending, processing, success, failed
    
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_retry_status ON retry_queue(status);
CREATE INDEX idx_retry_next ON retry_queue(next_retry_at);
CREATE INDEX idx_retry_sync_link ON retry_queue(sync_link_id);
CREATE INDEX idx_retry_tenant ON retry_queue(tenant_id);

-- ============================================
-- 6. WEBHOOK ENDPOINTS
-- ============================================
CREATE TABLE IF NOT EXISTS webhook_endpoints (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    
    -- Jira webhook config
    jira_webhook_url VARCHAR(500),
    jira_webhook_id VARCHAR(100),
    jira_webhook_secret_encrypted VARCHAR(255),
    jira_webhook_events TEXT[],
    
    -- Status
    status VARCHAR(50) DEFAULT 'active',
    last_ping_at TIMESTAMP,
    last_error TEXT,
    error_count INT DEFAULT 0,
    
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW(),
    
    CONSTRAINT fk_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);

CREATE INDEX idx_webhook_tenant ON webhook_endpoints(tenant_id);
CREATE INDEX idx_webhook_status ON webhook_endpoints(status);

-- ============================================
-- 7. IDEMPOTENCY KEYS (Duplicate prevention)
-- ============================================
CREATE TABLE IF NOT EXISTS idempotency_keys (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    
    idempotency_key VARCHAR(255) NOT NULL,
    response_code INT,
    response_body JSONB,
    
    created_at TIMESTAMP DEFAULT NOW(),
    
    CONSTRAINT unique_key UNIQUE (tenant_id, idempotency_key),
    CONSTRAINT fk_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);

CREATE INDEX idx_idempotency_key ON idempotency_keys(idempotency_key);
CREATE INDEX idx_idempotency_created ON idempotency_keys(created_at);

-- ============================================
-- 8. AUDIT LOGS (Security & Compliance)
-- ============================================
CREATE TABLE IF NOT EXISTS audit_logs (
    id BIGSERIAL PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    
    -- Who & What
    actor_type VARCHAR(50), -- system, admin, webhook
    actor_id VARCHAR(100),
    action VARCHAR(100),
    resource_type VARCHAR(100),
    resource_id VARCHAR(100),
    
    -- Changes
    changes JSONB, -- {"field": {"old": X, "new": Y}}
    
    -- Network info
    ip_address INET,
    user_agent VARCHAR(1000),
    
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_audit_tenant ON audit_logs(tenant_id);
CREATE INDEX idx_audit_action ON audit_logs(action);
CREATE INDEX idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX idx_audit_resource ON audit_logs(resource_type, resource_id);

-- ============================================
-- 9. SETTINGS (Key-value config per tenant)
-- ============================================
CREATE TABLE IF NOT EXISTS settings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    
    key VARCHAR(255) NOT NULL,
    value TEXT,
    
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW(),
    
    CONSTRAINT unique_setting UNIQUE (tenant_id, key),
    CONSTRAINT fk_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);

CREATE INDEX idx_settings_tenant ON settings(tenant_id);

-- ============================================
-- MATERIALIZED VIEWS FOR ANALYTICS
-- ============================================

CREATE VIEW v_sync_summary AS
SELECT 
    t.id as tenant_id,
    t.name as tenant_name,
    COUNT(sl.id) as total_issues,
    COUNT(CASE WHEN sl.sync_status = 'synced' THEN 1 END) as synced_count,
    COUNT(CASE WHEN sl.sync_status = 'failed' THEN 1 END) as failed_count,
    COUNT(CASE WHEN sl.has_conflict THEN 1 END) as conflict_count,
    COUNT(CASE WHEN rq.status = 'pending' THEN 1 END) as pending_retries
FROM tenants t
LEFT JOIN sync_links sl ON t.id = sl.tenant_id
LEFT JOIN retry_queue rq ON sl.id = rq.sync_link_id
WHERE t.deleted_at IS NULL
GROUP BY t.id, t.name;

-- ============================================
-- INITIALIZATION DATA
-- ============================================

-- Create first test tenant (optional - for development)
-- Uncomment to seed:
/*
INSERT INTO tenants (name, slug, status, sync_enabled)
VALUES 
  ('DGPays Development', 'dgpays-dev', 'active', true)
ON CONFLICT (slug) DO NOTHING;
*/
