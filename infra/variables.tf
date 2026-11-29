variable "name" {
  description = "What every resource's name starts with. The deploy role (bootstrap/) can only touch resources named this way, so change both together."
  type        = string
  default     = "secret-santa"
}

variable "region" {
  description = "Where the bucket, table and Lambda live."
  type        = string
  default     = "eu-west-2"
}

variable "domain_name" {
  description = "The site's address."
  type        = string
  default     = "santa.blakeslee.uk"
}

variable "hosted_zone_name" {
  description = "The Route 53 hosted zone domain_name is in."
  type        = string
  default     = "blakeslee.uk"
}

variable "hosting" {
  description = <<-EOT
    Where the site and API run, both on the table here. "aws": S3 and the
    Lambda behind CloudFront. "fly": the Node server on Fly.io (fly.toml),
    while the account can't make CloudFront distributions or run the Lambda;
    none of CloudFront or the Lambda is then managed, and santa.blakeslee.uk
    points at Fly. CI applies only "aws" (when the repository variable
    HOSTING is "aws"); while the site's on Fly, docs/fly.md sets up what it
    needs by hand, and nothing applies this.
  EOT
  type        = string

  validation {
    condition     = contains(["aws", "fly"], var.hosting)
    error_message = "hosting must be \"aws\" or \"fly\"."
  }
}
